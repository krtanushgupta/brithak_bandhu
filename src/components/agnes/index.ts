export { AgnesMascot } from './CharacterRenderer';
export type { AgnesMascotProps } from './CharacterRenderer';
export { AgnesFloatingCompanion } from './AgnesFloatingCompanion';
export { AgnesMessageInterface } from './AgnesMessageInterface';
export {
  deriveAgnesSystemState,
  getRoleGreeting,
  getRoleSuggestedActions,
} from './AgnesContextController';
export { AGNES_STATE_META, getExpressionSpec, useNaturalBlink } from './ExpressionController';
export { AGNES_EASE, AGNES_SPRING, getAgnesMotionRig } from './AnimationController';
export {
  AgnesHoverProvider,
  AgnesHoverTarget,
  useAgnesHover,
  useAgnesHoverContext,
} from './AgnesHoverContext';
export type { AgnesHoverExplanation, AgnesValidationReaction } from './AgnesHoverContext';
export type {
  AgnesChatMessage,
  AgnesSize,
  AgnesState,
  AgnesStateMeta,
  AgnesSystemSignals,
  AgnesTheme,
} from './types';
