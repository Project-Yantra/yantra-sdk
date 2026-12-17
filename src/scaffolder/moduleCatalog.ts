import type { PersistenceDriverName } from '../persistence/persistenceDriver.js';

export type ShellBrandSkin = 'corporate' | 'client_white_label';

export type PlatformModuleId =
  | 'auth_gma'
  | 'persistence_api'
  | 'model_vault'
  | 'decision_2'
  | 'live_voice'
  | 'scoped_memory'
  | 'harness_graph_loop'
  | 'spatial_shell_3zone'
  | 'sketch_overlay'
  | 'storybook_epub';

export interface PlatformModuleSpec {
  id: PlatformModuleId;
  title: string;
  phase: 'foundation' | 'intelligence' | 'experience' | 'deliverables_last_leg';
  summary: string;
  dependsOn: PlatformModuleId[];
}

export const PLATFORM_MODULES: PlatformModuleSpec[] = [
  {
    id: 'auth_gma',
    title: 'G / M / A Credentials Gate',
    phase: 'foundation',
    summary:
      'Google, Microsoft, Apple + Sandbox login with popup-stall timeout protection and runtime memory wipe on sign-out.',
    dependsOn: [],
  },
  {
    id: 'persistence_api',
    title: 'Abstract Persistence Driver',
    phase: 'foundation',
    summary:
      'JSON/DB-agnostic repository port with DriveJson, OneDriveJson, IndexedDB, and InMemory adapters + ETag locking.',
    dependsOn: [],
  },
  {
    id: 'model_vault',
    title: 'Decoupled Key Vault & Process Map',
    phase: 'foundation',
    summary:
      'Runtime key vault unlock, session wallet cap enforcement, and 4-slot Process-to-Model mapper.',
    dependsOn: [],
  },
  {
    id: 'decision_2',
    title: 'Gemini Decision 2 Triage Adapter',
    phase: 'intelligence',
    summary:
      'Up to 1,000 parallel yes/no, choice, and 1-5 rubric scores in ~120-170ms with $0 output token cost.',
    dependsOn: ['model_vault'],
  },
  {
    id: 'live_voice',
    title: 'Bidirectional Live 1 / Duplex 1 Voice & Vision',
    phase: 'intelligence',
    summary:
      'Silent memory seeding, Hands-Free vs Push-to-Talk room guard, 1-FPS frame-diff vision, and Indic personas.',
    dependsOn: ['model_vault'],
  },
  {
    id: 'scoped_memory',
    title: 'Standalone Scoped Deal Memory',
    phase: 'intelligence',
    summary:
      'Independent per-deal isolation, Meeting 1->N conflict superseding, private/shared tags, and resume checkpoints.',
    dependsOn: ['persistence_api'],
  },
  {
    id: 'harness_graph_loop',
    title: 'Harness + Directed Graph + Bounded Loops',
    phase: 'intelligence',
    summary:
      'Multi-Canvas graph runner, 2-turn bounded loops, Open Vision mode, and Meeting-Delta Cross-Board preview.',
    dependsOn: ['model_vault', 'decision_2', 'scoped_memory', 'persistence_api'],
  },
  {
    id: 'spatial_shell_3zone',
    title: '3-Zone Spatial Shell & Progressive Drawers',
    phase: 'experience',
    summary:
      'Pinned Top Command Rail, Voice-First Left Dock, and Calm Layer-1/Layer-2 Right Canvas (replaces vertical ledgers).',
    dependsOn: ['auth_gma'],
  },
  {
    id: 'sketch_overlay',
    title: 'Non-Destructive Sketch & Sticky Feedback Layer',
    phase: 'deliverables_last_leg',
    summary:
      'Internal vs Customer markup layers + portable feedback packet import/export (Last-Leg deliverable module).',
    dependsOn: ['persistence_api', 'spatial_shell_3zone'],
  },
  {
    id: 'storybook_epub',
    title: 'Fold-Flip Audio-Visual Book & EPUB 3.3',
    phase: 'deliverables_last_leg',
    summary:
      'Editorial 2-page spread reader with foldable hinge awareness and client-side EPUB 3.3 packaging (Last-Leg module).',
    dependsOn: ['spatial_shell_3zone'],
  },
];

export interface AppScaffoldManifest {
  appName: string;
  repoSlug: string;
  tagline: string;
  defaultDriver: PersistenceDriverName;
  defaultSkin: ShellBrandSkin;
  defaultPersonaId: string;
  preserveConfigFileName: string;
  selectedModules: PlatformModuleId[];
}

export const ANCHOR_GATE2_PRESET: AppScaffoldManifest = {
  appName: 'Anchor',
  repoSlug: 'Anchor',
  tagline: 'Executive AI Infrastructure Anchoring',
  defaultDriver: 'drive_json',
  defaultSkin: 'corporate',
  defaultPersonaId: 'vidur',
  preserveConfigFileName: 'public/anchor-config.json',
  selectedModules: [
    'auth_gma',
    'persistence_api',
    'model_vault',
    'decision_2',
    'live_voice',
    'scoped_memory',
    'harness_graph_loop',
    'spatial_shell_3zone',
  ],
};

export interface DependencyResolution {
  explicit: PlatformModuleId[];
  autoWired: Array<{ id: PlatformModuleId; requiredBy: PlatformModuleId[] }>;
  finalOrdered: PlatformModuleId[];
}

export function resolveModuleDependencies(selected: PlatformModuleId[]): DependencyResolution {
  const explicitSet = new Set<PlatformModuleId>(selected);
  const requiredByMap = new Map<PlatformModuleId, Set<PlatformModuleId>>();
  const allSet = new Set<PlatformModuleId>(selected);
  const specMap = new Map<PlatformModuleId, PlatformModuleSpec>(
    PLATFORM_MODULES.map((m) => [m.id, m])
  );

  const visit = (modId: PlatformModuleId, rootRequester: PlatformModuleId) => {
    const spec = specMap.get(modId);
    if (!spec) return;
    for (let i = 0; i < spec.dependsOn.length; i++) {
      const dep = spec.dependsOn[i];
      allSet.add(dep);
      if (!explicitSet.has(dep)) {
        const reqs = requiredByMap.get(dep) ?? new Set<PlatformModuleId>();
        reqs.add(rootRequester);
        requiredByMap.set(dep, reqs);
      }
      visit(dep, rootRequester);
    }
  };

  for (let i = 0; i < selected.length; i++) {
    visit(selected[i], selected[i]);
  }

  const finalOrdered = PLATFORM_MODULES.map((m) => m.id).filter((id) => allSet.has(id));
  const autoWired = finalOrdered
    .filter((id) => !explicitSet.has(id))
    .map((id) => ({
      id,
      requiredBy: Array.from(requiredByMap.get(id) ?? []),
    }));

  return {
    explicit: PLATFORM_MODULES.map((m) => m.id).filter((id) => explicitSet.has(id)),
    autoWired,
    finalOrdered,
  };
}
