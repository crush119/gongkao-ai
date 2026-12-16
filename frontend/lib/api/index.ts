import { agentApi } from "./agent";
import { analyticsApi } from "./analytics";
import { questionsApi } from "./questions";
import { settingsApi } from "./settings";

export {
  API_BASE,
  ApiError,
  DEFAULT_TIMEOUT_MS,
  LLM_TIMEOUT_MS,
  request,
  setAuthTokenProvider,
} from "./client";
export { agentApi } from "./agent";
export { analyticsApi } from "./analytics";
export { questionsApi } from "./questions";
export { settingsApi } from "./settings";

export const api = {
  ...questionsApi,
  ...agentApi,
  ...analyticsApi,
  ...settingsApi,
};
