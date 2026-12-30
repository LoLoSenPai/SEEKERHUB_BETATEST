import { storeVerificationEnabled } from "./verification";

export function isStoreImportEnabled() {
  return process.env.STORE_IMPORT_ENABLED === "true" && storeVerificationEnabled();
}

export function dapportBridgeEnabled() {
  return process.env.DAPPORT_BRIDGE_ENABLED === "true" && isStoreImportEnabled();
}
