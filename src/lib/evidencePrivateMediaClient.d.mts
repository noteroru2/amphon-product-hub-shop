/** Type declarations for the audited JavaScript private-media adapter. */
export type EvidencePrivateMediaRequest = {
  baseUrl: string
  publishableKey: string
  accessToken: string
  imageId: string
  purpose: 'PREVIEW' | 'EXPORT'
  proxyUrl?: string
  fetchImpl?: typeof fetch
}
export declare function loadPrivateEvidenceImage(request: EvidencePrivateMediaRequest): Promise<Blob>
