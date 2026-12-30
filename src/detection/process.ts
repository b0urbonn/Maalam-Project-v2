// The visible steps of one check: what Maalam looked at, in order, and what
// each step found. Shown while a scan runs, on the result page and in the bubble.
export type StepId = 'frames' | 'visual' | 'text' | 'speech' | 'scam' | 'result';
export type StepState = 'waiting' | 'running' | 'done' | 'skipped' | 'failed';

export interface ProcessStep {
  id: StepId;
  title: string;
  state: StepState;
  /** One plain sentence about what happened. */
  detail?: string;
  /** Words read from the screen or heard in the sound. */
  text?: string;
  /** JPEG data URIs of the frames the detector saw. */
  images?: string[];
  /** Model scores, 0..100. */
  scores?: { label: string; value: number }[];
}

export interface DetectionProcess {
  at: number;
  steps: ProcessStep[];
}

type Kind = 'image' | 'video' | 'audio' | 'text' | 'live';

const TITLES: Record<StepId, string> = {
  frames: 'Get the frames',
  visual: 'Check for AI or face swap',
  text: 'Read the text',
  speech: 'Turn speech into text',
  scam: 'Look for scam signs',
  result: 'Result',
};

const STEPS: Record<Kind, StepId[]> = {
  image: ['frames', 'visual', 'text', 'scam', 'result'],
  video: ['frames', 'visual', 'text', 'speech', 'scam', 'result'],
  live: ['frames', 'visual', 'text', 'speech', 'scam', 'result'],
  audio: ['speech', 'scam', 'result'],
  text: ['text', 'scam', 'result'],
};

/** Text kept per step, so a saved check stays small. */
const MAX_TEXT = 1500;

export type ProcessListener = (process: DetectionProcess) => void;

export interface ProcessTracker {
  update(id: StepId, state: StepState, patch?: Omit<Partial<ProcessStep>, 'id' | 'title' | 'state'>): void;
}

export function trackProcess(kind: Kind, onChange?: ProcessListener): ProcessTracker {
  let process: DetectionProcess = {
    at: Date.now(),
    steps: STEPS[kind].map((id) => ({ id, title: TITLES[id], state: 'waiting' })),
  };
  onChange?.(process);
  return {
    update(id, state, patch) {
      process = {
        ...process,
        steps: process.steps.map((step) =>
          step.id === id
            ? { ...step, ...patch, state, ...(patch?.text && { text: patch.text.trim().slice(0, MAX_TEXT) }) }
            : step
        ),
      };
      onChange?.(process);
    },
  };
}

/** Marks the step that was running when a check stopped with an error. */
export function failProcess(process: DetectionProcess, message: string): DetectionProcess {
  return {
    ...process,
    steps: process.steps.map((step) =>
      step.state === 'running' ? { ...step, state: 'failed', detail: message } : step
    ),
  };
}

export function parseProcess(json: string | null | undefined): DetectionProcess | null {
  if (!json) return null;
  try {
    const value = JSON.parse(json);
    return Array.isArray(value?.steps) && typeof value.at === 'number' ? value : null;
  } catch {
    return null;
  }
}
