import { createClient } from "@base44/sdk";

const appId = import.meta.env.VITE_BASE44_APP_ID;

if (!appId) {
  throw new Error("Base44 app ID is missing. Build and deploy with the Base44 CLI.");
}

export const base44 = createClient({
  appId,
  serverUrl: "",
  appBaseUrl: window.location.origin
});
