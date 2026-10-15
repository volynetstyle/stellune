import registry from './registry.json' with { type: 'json' };

/** Exact local content revisions; retrieval dates are deliberately not used as dataset versions. */
export const DATASET_REVISIONS: readonly string[] = Object.freeze(
  registry.datasets.map((dataset) => `${dataset.id}@sha256:${dataset.sha256}`),
);

export const OBSERVATION_DATASET_REVISIONS: readonly string[] = Object.freeze(
  registry.datasets
    .filter((dataset) => ['sky-photometry', 'planetary-pck'].includes(dataset.id))
    .map((dataset) => `${dataset.id}@sha256:${dataset.sha256}`),
);
