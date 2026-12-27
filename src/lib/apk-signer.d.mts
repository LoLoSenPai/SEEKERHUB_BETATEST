export function readApkSigner(filePath: string): Promise<string | null>;
export function readApkSignerDetails(filePath: string): Promise<{
  signerSha256: string;
  androidDebugCertificate: boolean;
} | null>;
