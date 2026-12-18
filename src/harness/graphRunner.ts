export type GraphNodeStatus = 'pending' | 'active' | 'locked' | 'ripple';

export interface GraphNodeSpec<NodeId extends string> {
  id: NodeId;
  label: string;
  downstream: NodeId[];
}

export interface CanvasBranch<NodeId extends string, Payload> {
  canvasId: string;
  label: string;
  parentCanvasId: string | null;
  versionTag: string;
  nodeStates: Record<NodeId, GraphNodeStatus>;
  payload: Payload;
  createdAt: string;
  updatedAt: string;
}

function clonePayload<T>(val: T): T {
  const g = globalThis as unknown as { structuredClone?: <U>(x: U) => U };
  if (typeof g.structuredClone === 'function') return g.structuredClone(val);
  return JSON.parse(JSON.stringify(val)) as T;
}

export class DirectedGraphRunner<NodeId extends string, Payload> {
  private specs: Map<NodeId, GraphNodeSpec<NodeId>>;
  private canvases = new Map<string, CanvasBranch<NodeId, Payload>>();
  private activeCanvasId = '';

  constructor(specs: GraphNodeSpec<NodeId>[]) {
    this.specs = new Map(specs.map((s) => [s.id, s]));
  }

  public initBaseline(params: {
    canvasId?: string;
    label?: string;
    initialPayload: Payload;
    initialActiveNode: NodeId;
  }): CanvasBranch<NodeId, Payload> {
    const id = params.canvasId ?? 'canvas-baseline';
    const nodeStates = {} as Record<NodeId, GraphNodeStatus>;
    this.specs.forEach((_spec, key) => {
      nodeStates[key] = key === params.initialActiveNode ? 'active' : 'pending';
    });
    const now = new Date().toISOString();
    const branch: CanvasBranch<NodeId, Payload> = {
      canvasId: id,
      label: params.label ?? 'Baseline',
      parentCanvasId: null,
      versionTag: 'v1.0',
      nodeStates,
      payload: clonePayload(params.initialPayload),
      createdAt: now,
      updatedAt: now,
    };
    this.canvases.set(id, branch);
    this.activeCanvasId = id;
    return clonePayload(branch);
  }

  public getActiveCanvas(): CanvasBranch<NodeId, Payload> {
    const found = this.canvases.get(this.activeCanvasId);
    if (!found) {
      throw new Error('No active canvas initialized in DirectedGraphRunner.');
    }
    return clonePayload(found);
  }

  public listCanvases(): CanvasBranch<NodeId, Payload>[] {
    return Array.from(this.canvases.values()).map((c) => clonePayload(c));
  }

  public setActiveCanvas(canvasId: string): CanvasBranch<NodeId, Payload> {
    if (!this.canvases.has(canvasId)) {
      throw new Error(`Canvas "${canvasId}" not found.`);
    }
    this.activeCanvasId = canvasId;
    return this.getActiveCanvas();
  }

  public branchCanvas(params: {
    sourceCanvasId?: string;
    newCanvasId?: string;
    label: string;
    versionTag?: string;
    mutatePayload?: (draft: Payload) => Payload;
    changedNodes?: NodeId[];
  }): CanvasBranch<NodeId, Payload> {
    const srcId = params.sourceCanvasId ?? this.activeCanvasId;
    const src = this.canvases.get(srcId);
    if (!src) {
      throw new Error(`Source canvas "${srcId}" does not exist.`);
    }
    const newId = params.newCanvasId ?? `canvas-${Date.now().toString(36)}`;
    const nextPayload = params.mutatePayload
      ? params.mutatePayload(clonePayload(src.payload))
      : clonePayload(src.payload);

    let nextStates = { ...src.nodeStates };
    const changed = params.changedNodes ?? [];
    for (let i = 0; i < changed.length; i++) {
      nextStates = this.computeRipple(nextStates, changed[i]);
    }

    const now = new Date().toISOString();
    const branch: CanvasBranch<NodeId, Payload> = {
      canvasId: newId,
      label: params.label,
      parentCanvasId: src.canvasId,
      versionTag: params.versionTag ?? 'v1.1-delta',
      nodeStates: nextStates,
      payload: nextPayload,
      createdAt: now,
      updatedAt: now,
    };
    this.canvases.set(newId, branch);
    return clonePayload(branch);
  }

  public lockAndPropagate(
    changedNode: NodeId,
    updater?: (payload: Payload) => Payload,
    canvasId = this.activeCanvasId
  ): CanvasBranch<NodeId, Payload> {
    const branch = this.canvases.get(canvasId);
    if (!branch) {
      throw new Error(`Canvas "${canvasId}" not found.`);
    }
    if (updater) {
      branch.payload = updater(clonePayload(branch.payload));
    }
    branch.nodeStates = this.computeRipple(branch.nodeStates, changedNode);
    branch.updatedAt = new Date().toISOString();
    return clonePayload(branch);
  }

  public resolveAllRipples(
    resolver: (payload: Payload) => Payload,
    canvasId = this.activeCanvasId
  ): CanvasBranch<NodeId, Payload> {
    const branch = this.canvases.get(canvasId);
    if (!branch) {
      throw new Error(`Canvas "${canvasId}" not found.`);
    }
    branch.payload = resolver(clonePayload(branch.payload));
    this.specs.forEach((_spec, key) => {
      branch.nodeStates[key] = 'locked';
    });
    branch.updatedAt = new Date().toISOString();
    return clonePayload(branch);
  }

  public renameCanvas(canvasId: string, newLabel: string): CanvasBranch<NodeId, Payload> {
    const branch = this.canvases.get(canvasId);
    if (!branch) {
      throw new Error(`Canvas "${canvasId}" not found.`);
    }
    const clean = newLabel.trim();
    if (clean) {
      branch.label = clean;
      branch.updatedAt = new Date().toISOString();
    }
    return clonePayload(branch);
  }

  public deleteCanvas(
    canvasId: string,
    baselineCanvasId = 'canvas-baseline'
  ): CanvasBranch<NodeId, Payload> {
    if (canvasId === baselineCanvasId || this.canvases.size <= 1) {
      throw new Error('Baseline canvas cannot be deleted.');
    }
    if (!this.canvases.has(canvasId)) {
      return this.getActiveCanvas();
    }
    this.canvases.delete(canvasId);
    if (this.activeCanvasId === canvasId) {
      const fallbackId = this.canvases.has(baselineCanvasId)
        ? baselineCanvasId
        : Array.from(this.canvases.keys())[0];
      this.activeCanvasId = fallbackId;
    }
    return this.getActiveCanvas();
  }

  public promoteBranchToBaseline(
    sourceCanvasId: string,
    baselineCanvasId = 'canvas-baseline'
  ): CanvasBranch<NodeId, Payload> {
    const src = this.canvases.get(sourceCanvasId);
    const base = this.canvases.get(baselineCanvasId);
    if (!src || !base) {
      throw new Error('Cannot promote branch: source or baseline canvas missing.');
    }
    base.payload = clonePayload(src.payload);
    base.nodeStates = { ...src.nodeStates };
    base.versionTag = src.versionTag;
    base.updatedAt = new Date().toISOString();
    this.activeCanvasId = baselineCanvasId;
    return clonePayload(base);
  }

  private computeRipple(
    current: Record<NodeId, GraphNodeStatus>,
    changedNode: NodeId
  ): Record<NodeId, GraphNodeStatus> {
    const next = { ...current };
    next[changedNode] = 'locked';
    const spec = this.specs.get(changedNode);
    if (!spec) return next;
    for (let i = 0; i < spec.downstream.length; i++) {
      const target = spec.downstream[i];
      if (next[target] === 'locked' || next[target] === 'active') {
        next[target] = 'ripple';
      }
    }
    return next;
  }
}
