export const builds = { original: "v1.4.0", target: "v1.4.1" } as const;

export const examples = {
  Bug: {
    label: "Frozen compass",
    description: "When I open the map on Sunset Ridge, the compass stops moving as I turn.",
    reply: "The compass now updates with the map open. Turn your phone and check the heading.",
  },
  Idea: {
    label: "Offline map",
    description: "Let me save the Sunset Ridge map before I hike out of coverage.",
    reply: "You can now save a map. Save Sunset Ridge, then open it in airplane mode.",
  },
};

export type DemoState = {
  step: "Invite" | "Test" | "Review" | "Retest" | "Result";
  sgt: boolean;
  type: keyof typeof examples;
  description: string;
  fixed?: boolean;
};

export const initialDemo: DemoState = {
  step: "Invite", sgt: false, type: "Bug", description: examples.Bug.description,
};

export type DemoAction =
  | { kind: "audience"; sgt: boolean }
  | { kind: "preview" }
  | { kind: "example"; type: DemoState["type"] }
  | { kind: "edit"; description: string }
  | { kind: "send" }
  | { kind: "request" }
  | { kind: "answer"; version: string; fixed: boolean }
  | { kind: "reset" };

export function updateDemo(state: DemoState, action: DemoAction): DemoState {
  switch (action.kind) {
    case "audience": return { ...state, sgt: action.sgt };
    case "preview": return { ...state, step: "Test" };
    case "example": return { ...state, type: action.type, description: examples[action.type].description };
    case "edit": return { ...state, description: action.description };
    case "send": return state.description.trim() ? { ...state, step: "Review" } : state;
    case "request": return { ...state, step: "Retest" };
    case "answer":
      if (state.step !== "Retest" || action.version !== builds.target) return state;
      return { ...state, step: "Result", fixed: action.fixed };
    case "reset": return initialDemo;
  }
}
