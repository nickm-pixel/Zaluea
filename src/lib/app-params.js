import { getAccessToken } from "@base44/sdk";

const isNode = typeof window === "undefined";

const clearStoredAccessToken = () => {
  if (!isNode) {
    window.localStorage.removeItem("base44_access_token");
    window.localStorage.removeItem("token");
  }
};

const clearRequested = () =>
  !isNode && new URLSearchParams(window.location.search).get("clear_access_token") === "true";

if (clearRequested()) clearStoredAccessToken();

export const appParams = {
  appId: import.meta.env.VITE_BASE44_APP_ID,
  token: getAccessToken(),
  functionsVersion: import.meta.env.VITE_BASE44_FUNCTIONS_VERSION,
  appBaseUrl: import.meta.env.VITE_BASE44_APP_BASE_URL
};
