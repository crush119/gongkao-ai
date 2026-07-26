"""Agent 路由：对题目做即时诊断（可针对已存题或临时题目）。"""
from __future__ import annotations

import json

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from app.api.schemas import (
    BatchDiagnoseRequest,
    BatchDiagnoseResponse,
    DiagnoseRequest,
    DiagnoseResponse,
    ModuleDiagnoseRequest,
    ModuleDiagnoseResponse,
    MultiModelDiagnoseRequest,
    MultiModelDiagnoseResponse,
)
from app.db.models import Diagnosis, Question
from app.db.session import get_session
from app.services.agent_service import diagnose_module, diagnose_module_multi, diagnose_question

router = APIRouter(prefix="/api/agent", tags=["agent"])


@router.post("/diagnose", response_model=DiagnoseResponse)
def diagnose(payload: DiagnoseRequest, session: Session = Depends(get_session)):
    """对一道题进行结构化诊断。

    - 传 question_id：诊断已存在的题目，并把结果落库（覆盖旧诊断）。
    - 传 content 等字段：对临时题目做一次性诊断，不落库。
    """
    question: Question | None = None

    if payload.question_id is not None:
        question = session.get(Question, payload.question_id)
        if not question:
            raise HTTPException(status_code=404, detail="题目不存在")
        q_dict = {
            "content": question.content,
            "options": question.options,
            "correct_answer": question.correct_answer,
            "user_answer": question.user_answer,
            "explanation": question.explanation,
            "time_spent": question.time_spent,
            "module": question.module or payload.module or "",
        }
    else:
        if not payload.content:
            raise HTTPException(
                status_code=400, detail="需提供 question_id 或 content"
            )
        options = payload.options
        if isinstance(options, (dict, list)):
            options = json.dumps(options, ensure_ascii=False)
        q_dict = {
            "content": payload.content,
            "options": options,
            "correct_answer": payload.correct_answer,
            "user_answer": payload.user_answer,
            "explanation": payload.explanation,
            "time_spent": payload.time_spent,
            "module": payload.module or "",
        }

    try:
        result = diagnose_question(
            q_dict,
            use_rag=payload.use_rag,
            custom_prompt=payload.custom_prompt or "",
        )
    except Exception as e:
        err_name = type(e).__name__
        err_msg = str(e)
        if "PermissionDenied" in err_name or "401" in err_msg or "Invalid token" in err_msg:
            detail = "LLM API 认证失败（API Key 无效或已过期），请在「设置」页面更新。"
        elif "Connection" in err_name or "timeout" in err_msg.lower():
            detail = "无法连接 LLM API，请检查网络或 API 地址配置。"
        else:
            detail = f"AI 诊断调用失败：{err_name} - {err_msg[:200]}"
        raise HTTPException(status_code=502, detail=detail)

    # 若针对已存题目，落库诊断结果（先删旧的）
    if question is not None:
        if question.diagnosis is not None:
            session.delete(question.diagnosis)
            session.commit()
            session.refresh(question)

        diagnosis = Diagnosis(
            question_id=question.id,
            module=result.get("module"),
            knowledge_point=result.get("knowledge_point"),
            error_reason=result.get("error_reason"),
            correct_reasoning=result.get("correct_reasoning"),
            core_concept=result.get("core_concept"),
            shortcut_skills=result.get("shortcut_skills"),
            action_advice=result.get("action_advice"),
            raw_response=result.get("raw_response"),
            model_used=result.get("model_used"),
        )
        session.add(diagnosis)

        if not question.module and result.get("module"):
            question.module = result["module"]
        if result.get("knowledge_point"):
            question.knowledge_tag = result["knowledge_point"]
        if result.get("error_reason"):
            question.error_type = result["error_reason"]
        session.add(question)
        session.commit()

    return DiagnoseResponse(
        module=result.get("module", ""),
        knowledge_point=result.get("knowledge_point", ""),
        error_reason=result.get("error_reason", ""),
        correct_reasoning=result.get("correct_reasoning", ""),
        core_concept=result.get("core_concept", ""),
        shortcut_skills=result.get("shortcut_skills", ""),
        action_advice=result.get("action_advice", ""),
        rag_hits=result.get("rag_hits", 0),
        model_used=result.get("model_used"),
        question_id=question.id if question else None,
    )


@router.post("/module-diagnose", response_model=ModuleDiagnoseResponse)
def module_diagnose_endpoint(
    payload: ModuleDiagnoseRequest, session: Session = Depends(get_session)
):
    """对一个模块做综合诊断：错题摘要 + 完整知识库 → AI 系统性分析。"""
    # 查询该模块全部错题
    stmt = select(Question).where(
        Question.module == payload.module, Question.is_correct == False  # noqa: E712
    )
    wrong_questions = session.exec(stmt).all()

    if not wrong_questions:
        raise HTTPException(
            status_code=400, detail=f"模块「{payload.module}」暂无错题"
        )

    # 转为字典列表供 service 使用
    q_dicts = [
        {
            "content": q.content,
            "options": q.options,
            "correct_answer": q.correct_answer,
            "user_answer": q.user_answer,
            "knowledge_tag": q.knowledge_tag,
            "time_spent": q.time_spent,
        }
        for q in wrong_questions
    ]

    try:
        result = diagnose_module(
            module=payload.module,
            wrong_questions=q_dicts,
            custom_prompt=payload.custom_prompt or "",
        )
    except Exception as e:
        err_name = type(e).__name__
        err_msg = str(e)
        if "PermissionDenied" in err_name or "401" in err_msg or "Invalid token" in err_msg:
            detail = "LLM API 认证失败（API Key 无效或已过期），请在「设置」页面更新。"
        elif "Connection" in err_name or "timeout" in err_msg.lower():
            detail = "无法连接 LLM API，请检查网络或 API 地址配置。"
        else:
            detail = f"AI 诊断调用失败：{err_name} - {err_msg[:200]}"
        raise HTTPException(status_code=502, detail=detail)

    return ModuleDiagnoseResponse(**result)


@router.post("/batch-diagnose", response_model=BatchDiagnoseResponse)
def batch_diagnose_endpoint(
    payload: BatchDiagnoseRequest, session: Session = Depends(get_session)
):
    """对一个模块的全部未诊断错题逐一做 AI 诊断。"""
    # 查询该模块所有没有诊断的错题
    stmt = select(Question).where(
        Question.module == payload.module, Question.is_correct == False  # noqa: E712
    )
    all_wrong = session.exec(stmt).all()

    # 过滤掉已有诊断的
    undiagnosed = [q for q in all_wrong if q.diagnosis is None]

    diagnosed_count = 0
    failed_count = 0

    for question in undiagnosed:
        q_dict = {
            "content": question.content,
            "options": question.options,
            "correct_answer": question.correct_answer,
            "user_answer": question.user_answer,
            "explanation": question.explanation,
            "time_spent": question.time_spent,
            "module": question.module or payload.module,
        }
        try:
            result = diagnose_question(
                q_dict,
                use_rag=True,
                custom_prompt=payload.custom_prompt or "",
            )

            # 落库诊断结果
            diagnosis = Diagnosis(
                question_id=question.id,
                module=result.get("module"),
                knowledge_point=result.get("knowledge_point"),
                error_reason=result.get("error_reason"),
                correct_reasoning=result.get("correct_reasoning"),
                core_concept=result.get("core_concept"),
                shortcut_skills=result.get("shortcut_skills"),
                action_advice=result.get("action_advice"),
                raw_response=result.get("raw_response"),
                model_used=result.get("model_used"),
            )
            session.add(diagnosis)

            # 更新 question 的标签字段
            if not question.module and result.get("module"):
                question.module = result["module"]
            if result.get("knowledge_point"):
                question.knowledge_tag = result["knowledge_point"]
            if result.get("error_reason"):
                question.error_type = result["error_reason"]
            session.add(question)
            session.commit()

            diagnosed_count += 1
        except Exception:
            failed_count += 1
            session.rollback()

    return BatchDiagnoseResponse(
        total=len(undiagnosed),
        diagnosed=diagnosed_count,
        failed=failed_count,
    )


@router.post("/multi-model-diagnose", response_model=MultiModelDiagnoseResponse)
def multi_model_diagnose_endpoint(
    payload: MultiModelDiagnoseRequest, session: Session = Depends(get_session)
):
    """多模型联合诊断：各模型独立分析 → 裁判模型综合。"""
    stmt = select(Question).where(
        Question.module == payload.module, Question.is_correct == False  # noqa: E712
    )
    wrong_questions = session.exec(stmt).all()

    if not wrong_questions:
        raise HTTPException(
            status_code=400, detail=f"模块「{payload.module}」暂无错题"
        )

    q_dicts = [
        {
            "content": q.content,
            "options": q.options,
            "correct_answer": q.correct_answer,
            "user_answer": q.user_answer,
            "knowledge_tag": q.knowledge_tag,
            "time_spent": q.time_spent,
        }
        for q in wrong_questions
    ]

    try:
        result = diagnose_module_multi(
            module=payload.module,
            wrong_questions=q_dicts,
            custom_prompt=payload.custom_prompt or "",
        )
    except Exception as e:
        err_name = type(e).__name__
        err_msg = str(e)
        if "PermissionDenied" in err_name or "401" in err_msg or "Invalid token" in err_msg:
            detail = "LLM API 认证失败（API Key 无效或已过期），请在「设置」页面更新。"
        elif "Connection" in err_name or "timeout" in err_msg.lower():
            detail = "无法连接 LLM API，请检查网络或 API 地址配置。"
        else:
            detail = f"AI 诊断调用失败：{err_name} - {err_msg[:200]}"
        raise HTTPException(status_code=502, detail=detail)

    return MultiModelDiagnoseResponse(**result)
