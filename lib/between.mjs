// The two events between this machine and the model, in the one order that is safe. After a tool: what lib/assist.mjs counts is
// counted on the result as it came and then masked with it. Before the model: the mask looks first; where it stops the turn
// nothing is added, and what is added otherwise is masked like a result.
import { hostInput } from './host-folders.mjs';
import * as assist from './assist.mjs';
import * as mask from './mask/events.mjs';

const lines = (steps) => (steps ?? []).map((step) => step.systemMessage.systemMessage);

// `input`: null where the event did not come whole.
export async function between(event, input, env = process.env) {
  if (!input) return mask.unread(event, env);
  input = hostInput(input);
  if (event === 'PreInvocation') return mask.beforeModel(input, env, async () => lines((await assist.handle(event, input, env)).injectSteps));
  const told = await assist.handle(event, input, env);
  const out = await mask.afterTool(told.overwriteResult === undefined ? input : { ...input, result: told.overwriteResult }, env);
  return out.overwriteResult === undefined ? told : out;
}

export const noted = mask.noteSeen;
