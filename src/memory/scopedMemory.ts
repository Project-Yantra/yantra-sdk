import type { PersistenceDriver } from '../persistence/persistenceDriver.js';

export type MemoryCategory =
  | 'vision_thesis'
  | 'constraint'
  | 'decision'
  | 'rejection'
  | 'stakeholder_note';

export type MemoryVisibility = 'private' | 'shared';

export interface CandidateMemory {
  category: MemoryCategory;
  topicKey: string;
  statement: string;
  visibility: MemoryVisibility;
  meetingNumber?: number;
  tags?: string[];
}

export interface MemoryEntry extends CandidateMemory {
  id: string;
  scopeId: string;
  status: 'active' | 'superseded';
  supersededById?: string;
  createdAt: string;
}

export interface SessionCheckpoint {
  scopeId: string;
  stageLabel: string;
  activeCanvasId: string;
  lastUnresolvedTradeOff: string;
  nextOpenQuestion: string;
  meetingCount: number;
  updatedAt: string;
}

export interface MemoryPacket {
  scopeId: string;
  visibilityFilter: 'all' | 'shared';
  estimatedTokens: number;
  checkpoint: SessionCheckpoint | null;
  activeEntries: MemoryEntry[];
  formattedContext: string;
}

export interface CommitReport {
  admitted: MemoryEntry[];
  superseded: MemoryEntry[];
  rejectedReasons: Array<{ statement: string; reason: string }>;
}

export type MemoryAdmissionGate = (
  scopeId: string,
  candidates: CandidateMemory[]
) => Promise<Array<{ admit: boolean; reason?: string }>>;

function countTokens(str: string): number {
  return Math.ceil(str.length / 4);
}

export class ScopedMemoryManager {
  private readonly driver: PersistenceDriver;
  private workingBuffers = new Map<string, string[]>();

  constructor(driver: PersistenceDriver) {
    this.driver = driver;
  }

  private ledgerCollection(scopeId: string): string {
    return `mem_ledger_${scopeId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  }

  public appendWorkingTurn(scopeId: string, turnText: string, maxTurns = 10): void {
    const buf = this.workingBuffers.get(scopeId) ?? [];
    buf.push(turnText);
    if (buf.length > maxTurns) {
      buf.splice(0, buf.length - maxTurns);
    }
    this.workingBuffers.set(scopeId, buf);
  }

  public getWorkingTurns(scopeId: string): string[] {
    return [...(this.workingBuffers.get(scopeId) ?? [])];
  }

  public async proposeEntries(
    scopeId: string,
    candidates: CandidateMemory[],
    gate?: MemoryAdmissionGate
  ): Promise<CommitReport> {
    if (!scopeId.trim()) {
      throw new Error('ScopedMemoryManager requires a non-empty scopeId.');
    }

    const verdicts = gate
      ? await gate(scopeId, candidates)
      : candidates.map((c) => ({
          admit: c.statement.trim().length >= 6,
          reason: c.statement.trim().length < 6 ? 'Statement too brief for durable memory.' : undefined,
        }));

    const existingRecords = await this.driver.list<MemoryEntry>(this.ledgerCollection(scopeId));
    const existingEntries = existingRecords.map((r) => r.data);

    const admitted: MemoryEntry[] = [];
    const superseded: MemoryEntry[] = [];
    const rejectedReasons: Array<{ statement: string; reason: string }> = [];

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const verdict = verdicts[i] ?? { admit: true };
      if (!verdict.admit) {
        rejectedReasons.push({
          statement: cand.statement,
          reason: verdict.reason ?? 'Filtered out by admission gate.',
        });
        continue;
      }

      const newId = `mem-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`;
      const entry: MemoryEntry = {
        ...cand,
        id: newId,
        scopeId,
        status: 'active',
        createdAt: new Date().toISOString(),
      };

      const conflicts = existingEntries.filter(
        (e) => e.scopeId === scopeId && e.status === 'active' && e.topicKey === cand.topicKey
      );
      for (let j = 0; j < conflicts.length; j++) {
        const oldEntry = conflicts[j];
        const updatedOld: MemoryEntry = {
          ...oldEntry,
          status: 'superseded',
          supersededById: newId,
        };
        await this.driver.upsert(this.ledgerCollection(scopeId), updatedOld.id, updatedOld);
        oldEntry.status = 'superseded';
        superseded.push(updatedOld);
      }

      await this.driver.upsert(this.ledgerCollection(scopeId), entry.id, entry);
      existingEntries.push(entry);
      admitted.push(entry);
    }

    return { admitted, superseded, rejectedReasons };
  }

  public async listLedger(
    scopeId: string,
    filter: { includeSuperseded?: boolean; visibility?: 'all' | 'private' | 'shared' } = {}
  ): Promise<MemoryEntry[]> {
    const records = await this.driver.list<MemoryEntry>(this.ledgerCollection(scopeId));
    return records
      .map((r) => r.data)
      .filter((e) => e.scopeId === scopeId)
      .filter((e) => (filter.includeSuperseded ? true : e.status === 'active'))
      .filter((e) => {
        if (!filter.visibility || filter.visibility === 'all') return true;
        return e.visibility === filter.visibility;
      });
  }

  public async writeCheckpoint(
    scopeId: string,
    checkpoint: Omit<SessionCheckpoint, 'scopeId' | 'updatedAt'>
  ): Promise<SessionCheckpoint> {
    const full: SessionCheckpoint = {
      ...checkpoint,
      scopeId,
      updatedAt: new Date().toISOString(),
    };
    await this.driver.upsert('mem_checkpoints', scopeId, full);
    return full;
  }

  public async getCheckpoint(scopeId: string): Promise<SessionCheckpoint | null> {
    const rec = await this.driver.get<SessionCheckpoint>('mem_checkpoints', scopeId);
    return rec ? rec.data : null;
  }

  public async getResumePacket(
    scopeId: string,
    opts: { maxTokens: number; focusTag?: string; visibility?: 'all' | 'shared' }
  ): Promise<MemoryPacket> {
    const visibilityFilter = opts.visibility ?? 'all';
    const checkpoint = await this.getCheckpoint(scopeId);
    const active = await this.listLedger(scopeId, {
      includeSuperseded: false,
      visibility: visibilityFilter === 'shared' ? 'shared' : 'all',
    });

    const sorted = [...active].sort((a, b) => {
      const rank = (e: MemoryEntry) =>
        (opts.focusTag && e.tags && e.tags.indexOf(opts.focusTag) >= 0 ? 10 : 0) +
        (e.category === 'vision_thesis' ? 5 : 0) +
        (e.category === 'rejection' ? 4 : 0);
      return rank(b) - rank(a);
    });

    const lines: string[] = [`[SCOPED MEMORY :: ${scopeId}]`];
    if (checkpoint) {
      lines.push(
        `Checkpoint (Meeting ${checkpoint.meetingCount} | Stage: ${checkpoint.stageLabel} | Canvas: ${checkpoint.activeCanvasId}): Open Trade-Off="${checkpoint.lastUnresolvedTradeOff}" | Next="${checkpoint.nextOpenQuestion}"`
      );
    }

    const packed: MemoryEntry[] = [];
    for (let i = 0; i < sorted.length; i++) {
      const entry = sorted[i];
      const line = `- [${entry.category.toUpperCase()}${entry.meetingNumber ? ` M${entry.meetingNumber}` : ''}] (${entry.topicKey}): ${entry.statement}`;
      const candidateText = lines.concat([line]).join('\n');
      if (countTokens(candidateText) > opts.maxTokens && packed.length > 0) {
        break;
      }
      lines.push(line);
      packed.push(entry);
    }

    const formattedContext = lines.join('\n');
    return {
      scopeId,
      visibilityFilter,
      estimatedTokens: countTokens(formattedContext),
      checkpoint,
      activeEntries: packed,
      formattedContext,
    };
  }

  public wipeScopeCache(scopeId?: string): void {
    if (scopeId) {
      this.workingBuffers.delete(scopeId);
    } else {
      this.workingBuffers.clear();
      this.driver.wipeRuntimeCache();
    }
  }
}
