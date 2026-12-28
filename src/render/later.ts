/** A program that the first frame can do without. It is compiled after the others, and whoever needs it sooner gets it
 *  at once: the picture never waits for it and is never drawn without it. */
export interface LaterPipeline {
  /** Compiles it now, if that has not begun. */
  begin(): Promise<void>;
  readonly done: Promise<void>;
  readonly ready: boolean;
  take(): GPUComputePipeline;
}

export function compiledLater(
  device: Pick<GPUDevice, 'createComputePipeline' | 'createComputePipelineAsync'>,
  after: Promise<unknown>,
  descriptor: GPUComputePipelineDescriptor,
): LaterPipeline {
  let made: GPUComputePipeline | undefined, begun: Promise<void> | undefined;
  const begin = () =>
    (begun ??= made
      ? Promise.resolve()
      : device.createComputePipelineAsync(descriptor).then((pipeline) => void (made ??= pipeline)));
  return {
    begin,
    done: after.then(begin),
    get ready() {
      return !!made;
    },
    take: () => (made ??= device.createComputePipeline(descriptor)),
  };
}
