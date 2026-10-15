export interface ResourceRevision {
  readonly id: string;
  readonly source: string;
  /** Null explicitly means the provider did not supply a content fingerprint. */
  readonly sha256: string | null;
}
