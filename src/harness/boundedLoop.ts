export interface LoopIterationRecord<State> {
  iteration: number;
  summary: string;
  stateSnapshot: State;
}

export interface BoundedLoopOutcome<State> {
  loopId: string;
  status: 'converged' | 'awaiting_human_checkpoint';
  iterationsRun: number;
  maxIterations: number;
  history: LoopIterationRecord<State>[];
  checkpointPrompt: string | null;
  finalState: State;
}

function cloneState<T>(val: T): T {
  const g = globalThis as unknown as { structuredClone?: <U>(x: U) => U };
  if (typeof g.structuredClone === 'function') return g.structuredClone(val);
  return JSON.parse(JSON.stringify(val)) as T;
}

export class BoundedLoopController {
  private readonly maxIterations: number;

  constructor(maxIterations = 2) {
    if (maxIterations < 1 || maxIterations > 3) {
      throw new Error('BoundedLoopController maxIterations must be between 1 and 3.');
    }
    this.maxIterations = maxIterations;
  }

  public async run<State>(params: {
    loopId: string;
    initialState: State;
    step: (current: State, iteration: number) => Promise<{
      nextState: State;
      converged: boolean;
      summary: string;
      checkpointQuestion?: string;
    }>;
  }): Promise<BoundedLoopOutcome<State>> {
    let state = cloneState(params.initialState);
    const history: LoopIterationRecord<State>[] = [];

    for (let i = 1; i <= this.maxIterations; i++) {
      const res = await params.step(state, i);
      state = cloneState(res.nextState);
      history.push({
        iteration: i,
        summary: res.summary,
        stateSnapshot: cloneState(state),
      });

      if (res.converged) {
        return {
          loopId: params.loopId,
          status: 'converged',
          iterationsRun: i,
          maxIterations: this.maxIterations,
          history,
          checkpointPrompt: null,
          finalState: state,
        };
      }

      if (i === this.maxIterations) {
        return {
          loopId: params.loopId,
          status: 'awaiting_human_checkpoint',
          iterationsRun: i,
          maxIterations: this.maxIterations,
          history,
          checkpointPrompt:
            res.checkpointQuestion ??
            `Reached bounded limit (${this.maxIterations} turns). Approve proposed option or branch a parallel canvas.`,
          finalState: state,
        };
      }
    }

    return {
      loopId: params.loopId,
      status: 'awaiting_human_checkpoint',
      iterationsRun: history.length,
      maxIterations: this.maxIterations,
      history,
      checkpointPrompt: 'Human confirmation required.',
      finalState: state,
    };
  }
}
