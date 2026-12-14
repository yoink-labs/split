import type { GroupSchedule, TripPhase } from '../tripPhases';

export interface Args {
  cadence:string; weights:number[];rate?:string; chargedAmount?:string; group: string; expense: string; member: string; name: string; self: string; placeholders?: string[];
  query: string; user?: string; email?: string; phone?: string; invitation?: string; discoverable?: 'on'|'off';
  invite: string; kind?: string; title?: string; amount?: string; payer?: string; currency?: string;
  notes?: string; date?: string; spreadStart?: string; spreadEnd?: string;
  nightPrices?: {day:string;amount:string}[];
  stays?: {member: string; start?: string; end?: string}[]; phase?: TripPhase | 'auto'; reason?: string; before?: string;
  bill?: { items: { title: string; amount: string; memberIDs?: string[]; shares?: number[] }[]; tax?: string; tip?: string };
  share?: string; shares?: number[];
  payers?: { member: string; amount: string }[];
  description?: string; start?: string; end?: string; simplify?: 'on'|'off'; format?: 'ledger'|'summary'|'json';
  text?: string; comment?: string; avatar?: string;
  csv?: string; file?: string; me?: string; mapping?: Record<string,string>;
  photos?: string[]; items?: string[]; expenses?: string[];
  from: string; to: string; category?:string; item:string; photo:string; action?:string; mode?: 'equal'|'exact'|'percent'|'shares'|'nights'|'adjustment'|'archive'|'restore'|'delete'; participants?: string[]; add?: string[]; remove?: string[]; values?: string[];
  yes?: boolean; revision?: string; preview?: boolean; settlement?: string; state?: 'handled'|'unhandled'|'pending'|'confirmed'; reset?: boolean;
  disputeReply?: string; report?: string;
  paid?: {member:string;amount:string}[]; clear?: boolean;
  pending?: boolean; pendingNote?: string; receiver?: string; note?: string;
  methods?: { platform: string; handle: string; preferred?: boolean }[]; paypal?: string; venmo?: string; mercado?: string; alias?: string;
}
export interface Member { id: string; userID: string|null; name: string; removed?: boolean }
export interface Group extends GroupSchedule { simplify?: boolean; kind?: string; defaultWeights?:Record<string,number>; tripRates?:Record<string,number>; id: string; name: string; currency: string; members: Member[]; canDelete?: boolean; isCreator?: boolean }
