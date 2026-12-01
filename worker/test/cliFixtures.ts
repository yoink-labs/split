// Existing feature tests exercise the applied result. Use the public review
// protocol when preparing those fixtures, leaving explicit preview calls alone.
import { reviewedWrites } from '../../cli/lib/catalog.mjs';
import { operate } from '../src/cli/operations';

function shouldApply(name:string, args:Record<string,unknown>) {
  return reviewedWrites.has(name) && !['expenses_unsettle','payments_record','groups_leave'].includes(name)
    && args.yes===undefined && args.revision===undefined && !args.preview
    && (name!=='import_splitwise' || args.me || args.group)
    && (!name.startsWith('expenses_handled-') || args.action);
}

export async function fixtureOperation(...input:Parameters<typeof operate>) {
  const [name,args,env,user,handle]=input;
  const result=await operate(...input);
  if (!shouldApply(name,args as Record<string,unknown>)) return result;
  if (!result || typeof result!=='object' || !('revision' in result)) throw new Error('Missing fixture preview');
  return operate(name,{...(args as object),yes:true,revision:result.revision},env,user,handle);
}

export async function fixtureResponse(send:(data:unknown)=>Promise<Response>,data:unknown) {
  const input=data as {name:string;arguments?:Record<string,unknown>};
  const first=await send(data);
  if (!first.ok || !shouldApply(input.name,input.arguments ?? {})) return first;
  const {revision}=await first.json<{revision:string}>();
  if (!revision) throw new Error('Missing fixture preview');
  return send({...input,arguments:{...input.arguments,yes:true,revision}});
}
