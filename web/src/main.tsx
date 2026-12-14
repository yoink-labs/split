import { expenseObligations, recordedBaseline, type HandledAmount } from "../../worker/src/ledger";
import { localDay } from "./dates";
import { DisputesScreen } from "./disputes";
import { SplitLogo } from "./ui";
import { Component, lazy, Suspense, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { startAppearance } from "./appearance";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Link,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { LedgerContext } from "./context";
import { LocalAIScreen, type Connection } from "./ai";
import {
  api,
  allocate,
  itemSplit,
  MAX_RECEIPTS,
  type ActiveInvite,
  type Expense,
  type Invitation,
  type SentFriendRequest,
  type ExpenseComment,
  type Group,
  type InboxReceipt,
  type Snapshot,
  type PaymentMethod,
} from "./data";
import { createDemoState, DEMO_USER } from "./demo";
import { paymentRole } from "./settlements";
import { ConverterScreen } from "./fxui";
import { canCombineExpense, combinationSuggestions, combinedEntry, type CombinationEvent } from "../../worker/src/combinationMath";
import { adjustedEntry, confirmed } from "../../worker/src/refundMath";
import { isAbort, mergeSnapshot, singleFlight } from "./refresh";
import {
  Account,
  HomeOverview,
  Join,
  MemberScreen,
  NewGroup,
} from "./screens";
import { AppShell } from "./shell";
import { FriendsScreen, InvitationsScreen } from "./people";
import { importGroupID, type ImportRow } from "../../worker/src/splitwiseCsv";
import "./style.css";
import "./pages.css";

const ExpenseForm = lazy(async () => ({ default: (await import("./expense")).ExpenseForm }));
const GroupSummary = lazy(async () => ({ default: (await import("./groupSummary")).GroupSummary }));
const GroupWorkspace = lazy(async () => ({ default: (await import("./groupWorkspace")).GroupWorkspace }));
const SplitwiseImport = lazy(async () => ({ default: (await import("./splitwise")).SplitwiseImport }));

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <section className="card card-pad" role="alert">
      <h2>Page unavailable</h2><p className="muted">Reload to try again.</p>
      <button type="button" className="btn" onClick={() => location.reload()}>Reload page</button>
    </section>;
  }
}

function RoutesBody() {
  const loc = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [loc.pathname]);
  return (
    <AppShell>
      <PageBoundary key={loc.pathname}>
      <Suspense fallback={<p className="route-loading" role="status">Loading page…</p>}>
      <Routes>
        <Route path="/" element={<HomeOverview />} />
        <Route path="/new" element={<NewGroup />} />
        <Route path="/join" element={<Join />} />
        <Route path="/invite/:code" element={<Join />} />
        <Route path="/you" element={<Account />} />
        <Route path="/friends" element={<FriendsScreen />} />
        <Route path="/disputes" element={<DisputesScreen />} />
        <Route path="/invitations" element={<InvitationsScreen />} />
        <Route path="/ai" element={<LocalAIScreen />} />
        <Route path="/import/splitwise" element={<SplitwiseImport />} />
        <Route path="/convert" element={<ConverterScreen />} />
        <Route path="/g/:gid" element={<GroupWorkspace />} />
        <Route path="/g/:gid/summary" element={<GroupSummary />} />
        <Route path="/g/:gid/m/:mid" element={<MemberScreen />} />
        <Route path="/g/:gid/new" element={<ExpenseForm />} />
        <Route path="/g/:gid/e/:eid" element={<GroupWorkspace />} />
        <Route path="/g/:gid/e/:eid/edit" element={<ExpenseForm />} />
        <Route
          path="*"
          element={
            <div className="card card-pad">
              <p>
                Page unavailable. <Link to="/">Return to Overview</Link>
              </p>
            </div>
          }
        />
      </Routes>
      </Suspense>
      </PageBoundary>
    </AppShell>
  );
}

/** Fully interactive in-memory demo workspace so every feature works locally without sign-in. */
function DemoLedger({ onExit }: { onExit: () => void }) {
  const initial = useMemo(() => createDemoState(), []);
  const [data, setData] = useState<Snapshot>(initial.snapshot);
  const latestImportData = useRef(data);
  useEffect(() => { latestImportData.current = data; }, [data]);
  const combinationsRef = useRef(new Map<string, { originals: Expense[]; groupID: string; events: CombinationEvent[] }>());
  const paymentHistory = useRef<{entry: Expense; action: string; timestamp: string}[]>([]);
  const handledAmountsRef = useRef(new Map<string, (HandledAmount & {id:string;decision:string|null})[]>());
  const commentsRef = useRef<Record<string, ExpenseComment[]>>(initial.comments);
  const claimEmails = useRef<Record<string, Record<string, string>>>({});
  const invitesRef = useRef<Record<string, ActiveInvite[]>>(initial.invites);
  const memberLinksRef = useRef<Record<string, { id: string; memberName: string; actorName: string; userName: string }[]>>({});
  const friendsRef = useRef(initial.directory.slice(0, 3).map((person, index) => index === 0
    ? { ...person, paymentMethods: [
      { platform: "venmo", handle: "@maya-lin", preferred: true },
      { platform: "zelle", handle: "maya@example.test" },
    ] } : person));
  const sentRequestsRef = useRef<SentFriendRequest[]>([
    { id: "demo-sent", label: "sam@example.test", expiresAt: Date.now() + 10 * 86_400_000 },
  ]);
  const invitationsRef = useRef<Invitation[]>(initial.invitations);
  const photosRef = useRef<Record<string, Blob>>(initial.photos);
  const inboxRef = useRef<InboxReceipt[]>(initial.inbox);
  const connections = useRef<Connection[]>([{
    id: "demo-computer", name: "Sample laptop", created_at: Date.now() - 3 * 86_400_000,
    last_used: Date.now() - 600_000, scope: "cli", is_remote: 0,
  }]);

  function storePhotos(photos: { id: string; data: string }[] = []) {
    const decoded = photos.map(({ id, data }) => ({
      id,
      image: new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: "image/jpeg" }),
    }));
    for (const { id, image } of decoded) photosRef.current[id] = image;
    return decoded.map(({ id }) => id);
  }

  const request = useCallback(
    async <T,>(path: string, body?: unknown, photo = false): Promise<T> => {
      if (path === "/v1/device/tokens" && body === undefined) return connections.current as T;
      if (path === "/v1/device/tokens" || path === "/v1/device/approve") {
        const isRemote = path === "/v1/device/tokens";
        const name = isRemote ? (body as { name: string }).name : "Sample computer";
        if (!name) throw new Error("Enter a token name.");
        const connection: Connection = {
          id: crypto.randomUUID(), name, created_at: Date.now(), last_used: null,
          scope: "cli", is_remote: isRemote ? 1 : 0,
        };
        connections.current = [connection, ...connections.current];
        return (isRemote ? { connection, token: `demo-${connection.id}` } : { name }) as T;
      }
      if (path === "/v1/device/review") return { name: "Sample computer" } as T;
      if (path === "/v1/device/revoke") {
        const { id } = body as { id: string };
        connections.current = connections.current.filter((connection) => connection.id !== id);
        return { revoked: true } as T;
      }

      const history = path.match(/^\/v1\/groups\/([\w-]+)\/history\?(.*)$/);
      if (history) {
        const [, groupID, query] = history;
        const filter = new URLSearchParams(query);
        const actor = data.groups.find(group => group.id === groupID)?.members.find(m => m.userID === DEMO_USER);
        const sampleExpense = initial.snapshot.entries.find(entry => entry.id === "demo-airbnb-stay");
        const sample = sampleExpense && sampleExpense.groupID === groupID ? [{
          id: "demo-airbnb-added", timestamp: "2026-11-21T00:30:00.000Z", actorName: actor?.name,
          actor: DEMO_USER, type: "expense", entity: sampleExpense.id, expense: sampleExpense.id,
          action: "add", title: sampleExpense.title, changes: {},
        }] : [];
        const combined = [...combinationsRef.current.values()].filter(record => record.groupID === groupID)
          .flatMap(record => record.events.flatMap(event => {
            const source = record.originals.find(entry => entry.id === filter.get("expense"));
            if (filter.has("expense") && !source && filter.get("expense") !== event.entryID) return [];
            const sources = record.originals.map(entry => entry.id);
            const undo = event.action === "uncombine";
            return [{
              id: event.entryID + event.action, timestamp: event.at, actorName: actor?.name,
              actor: event.actor, type: "expense", entity: source?.id ?? event.entryID, expense: source?.id ?? event.entryID,
              action: undo ? "undo-combine" : "combine", title: source?.title ?? event.title,
              changes: { sources: { before: undo ? sources : null, after: undo ? null : sources } },
            }];
          }));
        const payments = paymentHistory.current.filter(row => row.entry.groupID === groupID).map(({entry, action, timestamp}) => ({
          id: entry.id + action, timestamp, actorName: actor?.name, actor: DEMO_USER, member: actor?.id,
          type: "settlement", entity: entry.id, expense: entry.id, action, currency: entry.currency,
          payment: {from: entry.paidBy, to: entry.splits[0].memberID, amount: entry.amount,
            creator: data.groups.find(g => g.id === groupID)?.isCreator},
          changes: {status: {before: action === "record" ? null : "pending",
            after: action === "record" ? "pending" : action === "approve" ? "approved" : "declined"}},
        }));
        const events = [...sample, ...combined, ...payments].filter(event => {
          const time = Date.parse(event.timestamp);
          const day = event.timestamp.slice(0, 10);
          const since = filter.get("since"), until = filter.get("until");
          return (!filter.has("expense") || filter.get("expense") === event.expense || filter.get("expense") === event.entity) &&
            day >= (filter.get("from") || "") && day <= (filter.get("to") || "9999-12-31") &&
            (!filter.has("member") || filter.get("member") === actor?.id) &&
            (!filter.has("type") || filter.get("type") === event.type) &&
            (!since || time >= Date.parse(since)) && (!until || time < Date.parse(until));
        }).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
        return { events, next: null } as T;
      }

      const combinations = path.match(/^\/v1\/groups\/([\w-]+)\/(combine|combine-suggestions|combine-activity)$/);
      if (combinations) {
        const [, groupID, action] = combinations;
        const group = data.groups.find((group) => group.id === groupID);
        if (!group) throw new Error("Group unavailable.");
        const entries = data.entries.filter((entry) => entry.groupID === groupID);
        const eligible = entries.filter((entry) => canCombineExpense(entry, entries));
        if (action === "combine-suggestions") return { suggestions: combinationSuggestions(eligible) } as T;
        if (action === "combine-activity") return {
          events: [...combinationsRef.current.values()].filter((c) => c.groupID === groupID)
            .flatMap((c) => c.events).sort((a, b) => b.at.localeCompare(a.at)),
        } as T;
        const input = body as { entryIDs: string[] };
        const originals = eligible.filter((entry) => input.entryIDs.includes(entry.id))
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        if (originals.length < 2 || originals.length !== input.entryIDs.length) throw new Error("Choose available expenses.");
        const entryID = crypto.randomUUID();
        const entry = combinedEntry(entryID, originals, group.members.map((m) => ({ id: m.id, removed_at: m.removed })), input);
        const events: CombinationEvent[] = [{ entryID, title: entry.title, count: originals.length,
          actor: DEMO_USER, at: new Date().toISOString(), action: "combine" }];
        combinationsRef.current.set(entryID, { originals, groupID, events });
        const receiptIDs = originals.flatMap((original) => original.receiptIDs ?? []);
        setData((current) => ({ ...current, entries: [
          { ...entry, receiptIDs, combinedCount: originals.length, editable: false },
          ...current.entries.filter((original) => !input.entryIDs.includes(original.id)),
        ] }));
        return { entryID } as T;
      }
      const reverse = path.match(/^\/v1\/entries\/([\w-]+)\/uncombine$/);
      if (reverse) {
        const record = combinationsRef.current.get(reverse[1]);
        if (!record) throw new Error("Original expenses unavailable.");
        if (record.events.length === 1) {
          record.events.push({ ...record.events[0], at: new Date().toISOString(), action: "uncombine" });
          setData((current) => ({ ...current, entries: [
            ...current.entries.filter((entry) => entry.id !== reverse[1]), ...record.originals,
          ] }));
        }
        return { entryIDs: record.originals.map((entry) => entry.id) } as T;
      }

      // Photo download
      const photoMatch = path.match(/^\/v1\/entries\/([\w-]+)\/receipts\/([\w-]+)$/);
      if (photoMatch && photo) {
        const [, entryID, photoID] = photoMatch;
        const blob = data.entries.find((entry) => entry.id === entryID)?.receiptIDs?.includes(photoID)
          ? photosRef.current[photoID]
          : undefined;
        if (!blob) throw new Error("Receipt photo unavailable.");
        return blob as T;
      }

      // Receipts inbox: list / upload, photo, delete, pair, and move between expenses
      const myMember = (gid: string) => data.groups.find((g) => g.id === gid)?.members.find((m) => m.userID === DEMO_USER);
      const inboxList = path.match(/^\/v1\/groups\/([\w-]+)\/receipts$/);
      if (inboxList) {
        const gid = inboxList[1];
        const me = myMember(gid);
        if (!me) throw new Error("Group unavailable.");
        if (body === undefined) {
          return { receipts: inboxRef.current.filter((r) => r.groupID === gid).sort((a, b) => b.createdAt.localeCompare(a.createdAt)) } as T;
        }
        const { id, data: image, note } = body as { id: string; data: string; note?: string };
        const [stored] = storePhotos([{ id, data: image }]);
        inboxRef.current = [
          { id: stored, groupID: gid, uploadedBy: me.id, createdAt: new Date().toISOString(), ...(note ? { note } : {}), bytes: Math.floor((image.length * 3) / 4) },
          ...inboxRef.current,
        ];
        return { id: stored } as T;
      }
      const inboxPhoto = path.match(/^\/v1\/groups\/([\w-]+)\/receipts\/([\w-]+)$/);
      if (inboxPhoto && photo) {
        const [, gid, rid] = inboxPhoto;
        const blob = inboxRef.current.some((r) => r.id === rid && r.groupID === gid) ? photosRef.current[rid] : undefined;
        if (!blob) throw new Error("Receipt photo unavailable.");
        return blob as T;
      }
      const inboxAction = path.match(/^\/v1\/groups\/([\w-]+)\/receipts\/([\w-]+)\/(delete|pair)$/);
      if (inboxAction && body) {
        const [, gid, rid, action] = inboxAction;
        const receipt = inboxRef.current.find((r) => r.id === rid && r.groupID === gid);
        if (!receipt) throw new Error("This receipt is no longer in the inbox.");
        if (action === "delete") {
          if (receipt.uploadedBy !== myMember(gid)?.id) throw new Error("Only the person who uploaded this receipt can delete it.");
          inboxRef.current = inboxRef.current.filter((r) => r.id !== rid);
          delete photosRef.current[rid];
          return { ok: true } as T;
        }
        const { entryID } = body as { entryID: string };
        const entry = data.entries.find((e) => e.id === entryID && e.groupID === gid && e.kind === "expense");
        if (!entry) throw new Error("Choose an expense in this group.");
        if ((entry.receiptIDs?.length ?? 0) >= MAX_RECEIPTS) throw new Error(`This expense already has ${MAX_RECEIPTS} receipt photos.`);
        inboxRef.current = inboxRef.current.filter((r) => r.id !== rid);
        setData((prev) => ({
          ...prev,
          entries: prev.entries.map((e) => (e.id === entryID ? { ...e, receiptIDs: [...(e.receiptIDs ?? []), rid] } : e)),
        }));
        return { ok: true, entryID, receiptID: rid } as T;
      }
      const moveMatch = path.match(/^\/v1\/entries\/([\w-]+)\/receipts\/([\w-]+)\/move$/);
      if (moveMatch && body) {
        const [, fromID, rid] = moveMatch;
        const { entryID: toID } = body as { entryID: string | null };
        const from = data.entries.find((e) => e.id === fromID);
        if (!from?.receiptIDs?.includes(rid)) throw new Error("Receipt photo unavailable.");
        if (toID !== null) {
          const to = data.entries.find((e) => e.id === toID && e.groupID === from.groupID && e.kind === "expense");
          if (!to || toID === fromID) throw new Error("Choose another expense in this group.");
          if ((to.receiptIDs?.length ?? 0) >= MAX_RECEIPTS) throw new Error(`This expense already has ${MAX_RECEIPTS} receipt photos.`);
        } else {
          inboxRef.current = [
            { id: rid, groupID: from.groupID, uploadedBy: myMember(from.groupID)?.id ?? from.paidBy, createdAt: new Date().toISOString(), note: from.title, bytes: photosRef.current[rid]?.size ?? 0 },
            ...inboxRef.current,
          ];
        }
        setData((prev) => ({
          ...prev,
          entries: prev.entries.map((e) => {
            if (e.id === fromID) {
              const rest = (e.receiptIDs ?? []).filter((id) => id !== rid);
              const { receiptIDs: _r, ...without } = e;
              return rest.length ? { ...e, receiptIDs: rest } : without;
            }
            return e.id === toID ? { ...e, receiptIDs: [...(e.receiptIDs ?? []), rid] } : e;
          }),
        }));
        return { ok: true, entryID: toID, receiptID: rid } as T;
      }

      // Comments GET / POST
      const commentMatch = path.match(/^\/v1\/entries\/([\w-]+)\/comments$/);
      if (commentMatch) {
        const eid = commentMatch[1];
        if (body === undefined) {
          return { comments: commentsRef.current[eid] ?? [] } as T;
        }
        const b = body as { body: string };
        const created: ExpenseComment = {
          id: crypto.randomUUID(),
          entryID: eid,
          authorUserID: DEMO_USER,
          authorName: "Harris",
          body: b.body,
          createdAt: new Date().toISOString(),
          mine: true,
        };
        commentsRef.current[eid] = [...(commentsRef.current[eid] ?? []), created];
        setData((prev) => ({
          ...prev,
          entries: prev.entries.map((e) =>
            e.id === eid ? { ...e, commentCount: (e.commentCount ?? 0) + 1 } : e,
          ),
        }));
        return created as T;
      }

      // Invites GET / POST / revoke
      const invMatch = path.match(/^\/v1\/groups\/([\w-]+)\/invites$/);
      if (invMatch) {
        const gid = invMatch[1];
        if (body === undefined) return { invites: invitesRef.current[gid] ?? [] } as T;
        const b = body as { memberID?: string };
        const code = Math.random().toString(36).slice(2, 14).toUpperCase();
        const url = `https://split.yoinklabs.dev/invite/${code}`;
        const g = data.groups.find((x) => x.id === gid);
        const target = b.memberID ? g?.members.find((m) => m.id === b.memberID) : null;
        const inv: ActiveInvite = {
          id: crypto.randomUUID().replace(/-/g, "").padEnd(64, "0"),
          kind: target ? "member" : "group",
          memberID: target?.id ?? null,
          memberName: target?.name ?? null,
          expiresAt: Date.now() + 7 * 86400_000,
          url,
          code,
        };
        invitesRef.current[gid] = [
          inv,
          ...(invitesRef.current[gid] ?? []).filter((old) => !target || old.memberID !== target.id),
        ];
        return { url, code, id: inv.id } as T;
      }

      const revMatch = path.match(/^\/v1\/groups\/([\w-]+)\/invites\/([^/]+)\/revoke$/);
      if (revMatch) {
        const [, gid, id] = revMatch;
        invitesRef.current[gid] = (invitesRef.current[gid] ?? []).filter((x) => x.id !== id);
        return { ok: true } as T;
      }

      if (path === "/v1/import/splitwise" && body) {
        const { group, groupID, people, rows } = body as {
          group?: Omit<Group, "members">;
          groupID?: string;
          people: { name: string; displayName?: string; memberID?: string; userID?: string; me?: boolean }[];
          rows: ImportRow[];
        };
        const current = latestImportData.current;
        const id = group?.id ?? groupID ?? "";
        const existing = current.groups.find((g) => g.id === id);
        const target = existing ?? (group && { ...group, members: [] });
        if (!target) throw new Error("Group unavailable.");
        const members = [...target.members];
        const resolved = await Promise.all(people.map(async (person) => {
          const userID = person.me ? DEMO_USER : person.userID;
          const memberID = person.memberID ?? await importGroupID(person.me ? "me" : person.name.toLowerCase(), id);
          return { ...person, userID, memberID };
        }));
        const imported = resolved.map((person) => {
          const { userID, memberID } = person;
          const match = members.findIndex((member) => member.id === memberID || (userID && member.userID === userID));
          if (match === -1) {
            const account = userID && current.groups.flatMap((g) => g.members).find((member) => member.userID === userID);
            members.push({ id: memberID, userID: userID ?? null, name: person.displayName ?? (account ? account.name : person.name) });
          } else if (!members[match].userID) {
            members[match] = { ...members[match], name: person.displayName ?? members[match].name, userID: userID ?? null };
          }
          return { name: person.name, memberID: match < 0 ? memberID : members[match].id };
        });
        const memberIDs = new Map(imported.map((person) => [person.name, person.memberID]));
        const existingEntries = new Set(current.entries.map((entry) => entry.id));
        const copies = new Map<string, number>();
        const entries = await Promise.all(rows.map(async (row): Promise<Expense> => {
          const fingerprint = JSON.stringify({ ...row, exchange: undefined });
          const ordinal = copies.get(fingerprint) ?? 0;
          copies.set(fingerprint, ordinal + 1);
          const entryID = await importGroupID(JSON.stringify([fingerprint, ordinal]), id);
          const shares = (parts: ImportRow["splits"]) => parts.map((part) => ({ memberID: memberIDs.get(part.name)!, amount: part.amount }));
          return {
            id: entryID, groupID: target.id, title: row.title, kind: row.payment ? "settlement" : "expense",
            paidBy: memberIDs.get(row.payer)!, amount: row.amount, currency: row.currency, category: row.category,
            createdAt: row.day + "T12:00:00Z", splitMode: "exact", editable: true, splits: shares(row.splits),
            ...(row.payers ? { payers: shares(row.payers) } : {}),
            ...(row.exchange ? { exchange: row.exchange } : {}),
          };
        }));
        const inserted = entries.filter((entry) => !existingEntries.has(entry.id));
        const next = {
          ...current,
          groups: [{ ...target, members }, ...current.groups.filter((g) => g.id !== id)],
          entries: [...inserted, ...current.entries],
        };
        latestImportData.current = next;
        setData(next);
        return { groupID: target.id, created: !existing, inserted: inserted.length, duplicates: rows.length - inserted.length, people: imported } as T;
      }

      // Like toggle
      const likeMatch = path.match(/^\/v1\/entries\/([\w-]+)\/like$/);
      if (likeMatch) {
        const eid = likeMatch[1];
        setData((prev) => ({
          ...prev,
          entries: prev.entries.map((e) => {
            if (e.id !== eid) return e;
            const liked = !e.likedByMe;
            return { ...e, likedByMe: liked, likeCount: Math.max(0, (e.likeCount ?? 0) + (liked ? 1 : -1)) };
          }),
        }));
        return { ok: true } as T;
      }

      // Create group
      if (path === "/v1/groups" && body) {
        const b = body as Group;
        setData((prev) => ({ ...prev, groups: [{ ...b, canDelete: true, isCreator: true, members: b.members.map((m) => m.userID === DEMO_USER ? { ...m, paymentMethods: prev.paymentMethods } : m) }, ...prev.groups] }));
        return { ok: true } as T;
      }

      const categoryRoute = path.match(/^\/v1\/groups\/([\w-]+)\/categories$/);
      if (categoryRoute && body) {
        const { categories } = body as { categories: NonNullable<Group["categories"]> };
        setData(prev => ({
          ...prev,
          groups: prev.groups.map(group => group.id === categoryRoute[1] ? {
            ...group,
            categories: [...new Map([...(group.categories ?? []), ...categories].map(row =>
              [row.path.toLowerCase(), row])).values()],
          } : group),
        }));
        return { ok: true } as T;
      }

      // Update group
      const updGroup = path.match(/^\/v1\/groups\/([\w-]+)\/update$/);
      if (updGroup && body) {
        const gid = updGroup[1];
        const { reason: _reason, ...b } = body as Partial<Group> & { reason?: string };
        setData((prev) => ({
          ...prev,
          groups: prev.groups.map((g) => g.id === gid
            ? { ...g, ...b, tripRates: b.currency && b.currency !== g.currency ? undefined : g.tripRates }
            : g),
        }));
        return { ok: true } as T;
      }

      const tripRate = path.match(/^\/v1\/groups\/([\w-]+)\/trip-rate$/);
      if (tripRate && body) {
        const { currency, rateE8 } = body as { currency: string; rateE8: number | null };
        setData((prev) => ({
          ...prev,
          groups: prev.groups.map((group) => {
            if (group.id !== tripRate[1]) return group;
            const tripRates = { ...group.tripRates };
            if (rateE8 === null) delete tripRates[currency];
            else tripRates[currency] = rateE8;
            return { ...group, tripRates };
          }),
        }));
        return { ok: true } as T;
      }

      const deleteGroup = path.match(/^\/v1\/groups\/([\w-]+)\/delete$/);
      if (deleteGroup && body) {
        const id = deleteGroup[1];
        if (!data.groups.find((group) => group.id === id)?.canDelete) throw new Error("Only the group creator can delete this group.");
        setData((prev) => ({
          ...prev,
          groups: prev.groups.filter((group) => group.id !== id),
          entries: prev.entries.filter((entry) => entry.groupID !== id),
          settlementRequests: prev.settlementRequests?.filter((entry) => entry.groupID !== id),
        }));
        delete invitesRef.current[id];
        return { ok: true } as T;
      }

      const payMatch = path.match(/^\/v1\/groups\/([\w-]+)\/payment-profile$/);
      if ((payMatch || path === "/v1/profile/payment-methods") && body) {
        const { methods, shareWithFriends } = body as { methods: PaymentMethod[] | null; shareWithFriends?: boolean };
        setData((prev) => {
          const paymentMethods = payMatch ? prev.paymentMethods : methods ?? [];
          return {
            ...prev,
            paymentMethods,
            sharePaymentWithFriends: shareWithFriends ?? prev.sharePaymentWithFriends,
            groups: prev.groups.map((group) => payMatch && group.id !== payMatch[1] ? group : {
              ...group,
              members: group.members.map((person) => {
                if (person.userID !== DEMO_USER) return person;
                const paymentOverride = payMatch ? methods ?? undefined : person.paymentOverride;
                return { ...person, paymentOverride, paymentMethods: paymentOverride ?? paymentMethods ?? [] };
              }),
            }),
          };
        });
        return { ok: true } as T;
      }

      if (path === "/v1/people/known") return [...new Map([...initial.directory, ...friendsRef.current].map(({ userID, name, avatarURL }) => [userID, { userID, name, avatarURL }])).values()] as T;
      if (path === "/v1/people/shared") return initial.directory as T;
      if (path === "/v1/friends") return friendsRef.current as T;
      if (path === "/v1/friends/requests") {
        if (!body) return sentRequestsRef.current as T;
        const { email, userID } = body as { email?: string; userID?: string };
        const label = email?.trim().toLowerCase() ?? initial.directory.find((person) => person.userID === userID)?.name;
        if (label && !sentRequestsRef.current.some((item) => item.label === label)) sentRequestsRef.current = [
          { id: crypto.randomUUID(), label, expiresAt: Date.now() + 14 * 86_400_000 },
          ...sentRequestsRef.current,
        ];
        return { ok: true } as T;
      }
      const cancelFriend = path.match(/^\/v1\/friends\/requests\/([\w-]+)\/cancel$/);
      if (cancelFriend && body) {
        sentRequestsRef.current = sentRequestsRef.current.filter(({ id }) => id !== cancelFriend[1]);
        return { ok: true } as T;
      }
      const unfriend = path.match(/^\/v1\/friends\/([\w-]+)\/remove$/);
      if (unfriend && body) {
        friendsRef.current = friendsRef.current.filter((person) => person.userID !== unfriend[1]);
        return { ok: true } as T;
      }
      const link = path.match(/^\/v1\/groups\/([\w-]+)\/members\/([\w-]+)\/link$/);
      if (link && body) {
        const { userID } = body as { userID: string };
        const roster = data.groups.find((group) => group.id === link[1])?.members ?? [];
        const member = roster.find((person) => person.id === link[2] && !person.userID && !person.removed);
        const recipient = [...initial.directory, ...friendsRef.current].find((person) => person.userID === userID);
        if (!member || !recipient || roster.some((person) => person.userID === userID))
          throw new Error("Choose an available demo placeholder and account.");
        memberLinksRef.current[link[1]] = [
          { id: crypto.randomUUID(), memberName: member.name, actorName: "You", userName: recipient.name },
          ...(memberLinksRef.current[link[1]] ?? []),
        ];
        setData((prev) => ({ ...prev, groups: prev.groups.map((group) => group.id !== link[1] ? group : {
          ...group, members: group.members.map((person) => person.id === link[2] ? { ...person, userID } : person),
        }) }));
        return { ok: true } as T;
      }
      const activity = path.match(/^\/v1\/groups\/([\w-]+)\/member-links$/);
      if (activity) return { links: memberLinksRef.current[activity[1]] ?? [] } as T;
      const directInvite = path.match(/^\/v1\/groups\/([\w-]+)\/invites\/direct$/);
      if (directInvite && body) {
        const { userID } = body as { userID: string };
        const person = initial.directory.find((item) => item.userID === userID);
        const list = invitesRef.current[directInvite[1]] ?? [];
        const id = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
        invitesRef.current[directInvite[1]] = [
          { id, kind: "person", memberID: null, memberName: null, recipientName: person?.name ?? "Split user", expiresAt: Date.now() + 14 * 86_400_000 },
          ...list,
        ];
        return { id } as T;
      }
      if (path === "/v1/invitations" && body === undefined) return { invitations: invitationsRef.current } as T;
      const answer = path.match(/^\/v1\/invitations\/([a-f0-9]{64})\/(accept|decline)$/);
      if (answer) {
        const invite = invitationsRef.current.find((item) => item.id === answer[1]);
        if (!invite) throw new Error("Invitation not found.");
        invitationsRef.current = invitationsRef.current.filter((item) => item.id !== invite.id);
        if (invite.kind === "friend" && answer[2] === "accept")
          friendsRef.current = [...friendsRef.current, { userID: "demo-friend-request", name: invite.inviterName ?? "Split member" }];
        setData((prev) => ({
          ...prev,
          invitationCount: invitationsRef.current.length,
          groups: answer[2] === "decline" || invite.kind === "friend" || invite.kind === "linked" ? prev.groups : [{
            id: invite.groupID, name: invite.groupName, kind: invite.groupKind, currency: "EUR", simplify: true,
            members: [
              { id: invite.groupID + "-me", name: "Harris", userID: DEMO_USER, avatarURL: "preset:cobalt" },
              { id: invite.groupID + "-host", name: invite.inviterName ?? "Organizer", userID: "user-host", avatarURL: "preset:rose" },
            ],
          }, ...prev.groups],
        }));
        return { ok: true, groupID: invite.groupID } as T;
      }
      if (path === "/v1/profile/discoverable" && body) {
        const { discoverable } = body as { discoverable: boolean };
        setData((prev) => ({ ...prev, discoverable }));
        return { discoverable } as T;
      }

      // Add member
      const addMem = path.match(/^\/v1\/groups\/([\w-]+)\/members$/);
      if (addMem && body === undefined) {
        const group = data.groups.find((item) => item.id === addMem[1]);
        return { claimEmails: group?.members.flatMap((member) => {
          const email = claimEmails.current[addMem[1]]?.[member.id];
          return email && !member.removed && !member.userID ? [{ memberID: member.id, email }] : [];
        }) ?? [] } as T;
      }
      const editEmail = path.match(/^\/v1\/groups\/([\w-]+)\/members\/([\w-]+)\/email$/);
      if (editEmail && body) {
        const [, gid, mid] = editEmail;
        const { email } = body as { email: string | null };
        const emails = claimEmails.current[gid] ??= {};
        const normalized = email?.toLowerCase();
        if (emails[mid] !== normalized) {
          if (normalized) emails[mid] = normalized;
          else delete emails[mid];
          invitesRef.current[gid] = (invitesRef.current[gid] ?? []).filter((invite) => invite.memberID !== mid);
        }
        return { id: mid, email } as T;
      }
      if (addMem && body) {
        const gid = addMem[1];
        const b = body as { id: string; name: string; userID?: string; email?: string };
        if (b.email) (claimEmails.current[gid] ??= {})[b.id] = b.email.toLowerCase();
        setData((prev) => ({
          ...prev,
          groups: prev.groups.map((g) =>
            g.id === gid && !g.members.some((m) => m.id === b.id || (b.userID && m.userID === b.userID))
              ? { ...g, members: [...g.members, { id: b.id, name: b.name, userID: b.userID ?? null }] }
              : g,
          ),
        }));
        return { id: b.id } as T;
      }

      // Remove / Archive / Restore member
      const remMem = path.match(/^\/v1\/groups\/([\w-]+)\/members\/([\w-]+)\/remove$/);
      if (remMem && body) {
        const [, gid, mid] = remMem;
        const { mode } = body as { mode: "archive" | "delete" | "restore" };
        if (mode === "delete") {
          const used = data.entries.some(
            (e) =>
              e.groupID === gid &&
              (e.paidBy === mid || e.payers?.some((p) => p.memberID === mid) || e.splits.some((s) => s.memberID === mid)
                || e.bill?.items.some((item) => item.memberIDs.includes(mid))),
          );
          if (used) throw new Error("This person has expenses in the group. Retain them as an archived entity to keep balances accurate.");
          setData((prev) => ({
            ...prev,
            groups: prev.groups.map((g) =>
              g.id === gid ? { ...g, members: g.members.filter((m) => m.id !== mid) } : g,
            ),
          }));
        } else {
          setData((prev) => ({
            ...prev,
            groups: prev.groups.map((g) =>
              g.id === gid
                ? { ...g, members: g.members.map((m) => (m.id === mid ? { ...m, removed: mode === "archive" } : m)) }
                : g,
            ),
          }));
        }
        if (mode !== "restore") invitesRef.current[gid] = (invitesRef.current[gid] ?? []).filter((i) => i.memberID !== mid);
        return { ok: true } as T;
      }

      // Profile avatar
      if (path === "/v1/profile/avatar" && body) {
        const { avatarURL } = body as { avatarURL: string | null };
        setData((prev) => ({
          ...prev,
          avatarURL,
          groups: prev.groups.map((g) => ({
            ...g,
            members: g.members.map((m) => (m.userID === DEMO_USER ? { ...m, avatarURL } : m)),
          })),
        }));
        return { ok: true } as T;
      }

      // Create entry
      const paymentResponse = path.match(/^\/v1\/settlements\/([\w-]+)\/(approve|decline)$/);
      if (paymentResponse) {
        const [, id, action] = paymentResponse;
        const entry = data.settlementRequests?.find((payment) => payment.id === id);
        const group = data.groups.find(g => g.id === entry?.groupID);
        if (!entry || !group || !paymentRole(group, entry, DEMO_USER)) {
          throw new Error("Only the recipient or group creator can approve or reverse a payment.");
        }
        paymentHistory.current.unshift({ entry, action, timestamp: new Date().toISOString() });
        setData((prev) => ({
          ...prev,
          settlementRequests: prev.settlementRequests?.filter((payment) => payment.id !== id),
          entries: action === "approve"
            ? prev.entries.map((payment) => payment.id === id ? { ...payment, paymentStatus: "approved" } : payment)
            : prev.entries.filter((payment) => payment.id !== id),
        }));
        return { ok: true } as T;
      }

      if (path === "/v1/settlements" && body) {
        const entry = body as Expense;
        const payment: Expense = { ...entry, editable: false, paymentStatus: "pending",
          reportedAt: new Date().toISOString(), reporterMemberID: myMember(entry.groupID)?.id };
        if (!paymentHistory.current.some(row => row.entry.id === entry.id)) {
          paymentHistory.current.unshift({entry, action:"record", timestamp: payment.reportedAt!});
        }
        setData((prev) => prev.entries.some((item) => item.id === entry.id) ? prev : ({
          ...prev,
          entries: [payment, ...prev.entries],
          settlementRequests: [payment, ...(prev.settlementRequests ?? [])],
        }));
        return { ok: true, status: "pending" } as T;
      }
      if (path === "/v1/entries" && body) {
        const b = body as Expense & { photos?: { id: string; data: string }[] };
        const receiptIDs = storePhotos(b.photos);
        const { photos: _p, ...rest } = b;
        const next: Expense = { ...rest, editable: true, ...(receiptIDs.length ? { receiptIDs } : {}) };
        if (next.bill) next.bill = { ...next.bill, closed: next.bill.items.every((item) => item.memberIDs.length > 0) };
        setData((prev) => ({ ...prev, entries: [next, ...prev.entries] }));
        return { ok: true } as T;
      }

      const handledAmounts = path.match(/^\/v1\/entries\/([\w-]+)\/handled-amounts$/);
      if (handledAmounts) {
        const entry=data.entries.find(e=>e.id===handledAmounts[1]);
        const member=data.groups.find(g=>g.id===entry?.groupID)?.members.find(m=>m.userID===DEMO_USER && !m.removed);
        if (!entry || !member) throw new Error("Expense unavailable.");
        const options=entry.pending || entry.combinedCount ? [] : expenseObligations(entry).filter(line=>line.debtor===member.id);
        const reports=handledAmountsRef.current.get(entry.id) ?? [];
        if (!body) return {options,reports:reports.map(r=>({...r,canRespond:r.creditor===member.id && !r.decision}))} as T;
        const input=body as {action:string;report:string;creditor:string;currency:string;amount:number};
        const prior=reports.find(r=>r.id===input.report);
        if (input.action==="report") {
          if (prior) return {ok:true} as T;
          const line=options.find(o=>o.creditor===input.creditor && o.currency===input.currency);
          if (!line || input.amount<1 || input.amount>line.amount) throw new Error("Review the amount you owe.");
          reports.push({...line,id:input.report,amount:input.amount,decision:null});
        } else {
          if (!prior || prior.creditor!==member.id) throw new Error("Only the member owed this amount can respond.");
          prior.decision ??= input.action;
        }
        handledAmountsRef.current.set(entry.id,reports);
        setData(prev=>({...prev,entries:prev.entries.map(e=>e.id===entry.id ?
          {...e,handledAmounts:reports.filter(r=>r.decision!=="decline")} : e)}));
        return {ok:true} as T;
      }
      const handled = path.match(/^\/v1\/entries\/([\w-]+)\/(handled|handled-baseline)$/);
      if (handled && body) {
        // Mirrors the Worker: amounts already paid become the baseline, and reopening keeps it for next time.
        const input = body as { handled?: boolean; paid?: Record<string, number>; clear?: boolean };
        const entry = data.entries.find((e) => e.id === handled[1]);
        if (!entry) throw new Error("Expense unavailable.");
        const next = { ...entry, handled: handled[2] === "handled-baseline" || input.handled || undefined };
        const members = data.groups.find((g) => g.id === entry.groupID)?.members.map((m) => m.id) ?? [];
        // Computed before the state update so a refused amount reaches the form as an error.
        const saved = input.clear ? { ...next, handledBaseline: undefined }
          : input.paid ? { ...next, handledBaseline: recordedBaseline(next, input.paid, members) } : next;
        setData((prev) => ({ ...prev, entries: prev.entries.map((e) => e.id === saved.id ? saved : e) }));
        return { ok: true } as T;
      }

      // Pending entries: mark, confirm, adjust, or confirm with a refund
      const pendingMatch = path.match(/^\/v1\/entries\/([\w-]+)\/(pending|resolve)$/);
      if (pendingMatch && body) {
        const [, eid, action] = pendingMatch;
        const b = body as { pending?: boolean; note?: string; action?: string; amount?: number; refund?: Expense };
        const current = data.entries.find((entry) => entry.id === eid);
        if (!current) throw new Error("Expense unavailable.");
        const next = action === "pending"
          ? (b.pending ? { ...current, pending: true, ...(b.note ? { pendingNote: b.note } : {}) } : confirmed(current))
          : b.action === "adjust" ? adjustedEntry(current, b.amount!) : confirmed(current);
        if (!b.pending) delete next.pendingNote;
        setData((prev) => ({
          ...prev,
          entries: [
            ...(action === "resolve" && b.action === "refund" && b.refund ? [{ ...b.refund, editable: true }] : []),
            ...prev.entries.map((entry) => entry.id === eid ? next : entry),
          ],
        }));
        return { ok: true } as T;
      }

      // Edit / Delete entry
      const editMatch = path.match(/^\/v1\/entries\/([\w-]+)\/(edit|delete)$/);
      if (editMatch && body) {
        const [, eid, action] = editMatch;
        if (action === "delete") {
          setData((prev) => ({ ...prev, entries: prev.entries.filter((e) => e.id !== eid) }));
        } else {
          const { entry, photos } = body as { entry: Expense; photos?: { id: string; data: string }[] };
          const photoIDs = storePhotos(photos);
          setData((prev) => ({
            ...prev,
            entries: prev.entries.map((e) => e.id === eid ? {
              ...entry,
              handledAmounts:e.handledAmounts,
              handledBaseline:entry.handled && e.handled ? e.handledBaseline ?? expenseObligations(e,true) : undefined,
              phase: entry.phase === null ? undefined : entry.phase ?? e.phase,
              ...(entry.bill ? { bill: { ...entry.bill, closed: entry.bill.items.every((item) => item.memberIDs.length > 0) } } : {}),
              editable: e.editable,
              recurrence: e.recurrence,
              commentCount: e.commentCount,
              likeCount: e.likeCount,
              likedByMe: e.likedByMe,
              receiptIDs: [...new Set([...(e.receiptIDs ?? []), ...photoIDs])],
            } : e),
          }));
        }
        return { ok: true } as T;
      }

      // Repeat schedule
      const repMatch = path.match(/^\/v1\/groups\/([\w-]+)\/repeat$/);
      if (repMatch && body) {
        const { entryID, cadence } = body as { entryID: string; cadence: string };
        setData((prev) => ({
          ...prev,
          entries: prev.entries.map((e) =>
            e.id === entryID ? { ...e, recurrence: cadence === "off" ? null : cadence } : e,
          ),
        }));
        return { ok: true } as T;
      }

      // Fractional claim or close receipt
      const claimMatch = path.match(/^\/v1\/entries\/([\w-]+)\/(claim|close|reopen|receipt-people)$/);
      if (claimMatch && body) {
        const [, eid, action] = claimMatch;
        if (action === "receipt-people") {
          const current = data.entries.find((e) => e.id === eid);
          const { add, remove } = body as { add: string[]; remove: string[] };
          if (current && !current.bill && !add.length && current.splits.every((s) => remove.includes(s.memberID))) {
            throw new Error("Choose at least one person.");
          }
        }
        setData((prev) => ({
          ...prev,
          entries: prev.entries.map((e) => {
            if (e.id !== eid) return e;
            const bill = structuredClone(e.bill);
            if (action === "reopen") return bill ? { ...e, bill: { ...bill, closed: false } } : e;
            if (action === "receipt-people") {
              const { add, remove } = body as { add: string[]; remove: string[] };
              const change = (ids: string[]) => [...new Set([...ids.filter((id) => !remove.includes(id)), ...add])];
              if (!bill) {
                const ids = change(e.splits.map((split) => split.memberID));
                if (!ids.length || ids.every((id, i) => id === e.splits[i]?.memberID) && ids.length === e.splits.length) return e;
                const amounts = allocate(e.amount, ids.map(() => 1));
                return { ...e, splitMode: "equal" as const, splits: ids.map((memberID, i) => ({ memberID, amount: amounts[i] })) };
              }
              for (const item of bill.items) {
                const ids = change(item.memberIDs);
                if (JSON.stringify(ids) === JSON.stringify(item.memberIDs)) continue;
                item.memberIDs = ids;
                if (item.shares) item.shares = Object.fromEntries(Object.entries(item.shares).filter(([id]) => ids.includes(id)));
                delete item.roundingSeats;
                delete item.roundingWeights;
              }
            }
            if (!bill) return e;
            if (action === "close") {
              const { memberIDs } = body as { memberIDs: string[] };
              for (const item of bill.items) {
                if (!item.memberIDs.length) item.memberIDs = memberIDs;
              }
            } else if (action === "claim") {
              const { itemID, memberIDs, shares } = body as {
                itemID: string;
                memberIDs: string[];
                shares?: Record<string, number>;
              };
              const item = bill.items.find((i) => i.id === itemID);
              if (item) {
                if (JSON.stringify(item.memberIDs) !== JSON.stringify(memberIDs)) {
                  delete item.roundingSeats;
                  delete item.roundingWeights;
                }
                item.memberIDs = memberIDs;
                const nextShares = Object.fromEntries(
                  Object.entries({ ...item.shares, ...shares }).filter(([mid]) => memberIDs.includes(mid)),
                );
                if (Object.values(nextShares).some((w) => w !== 100)) item.shares = nextShares;
                else delete item.shares;
              }
            }
            if (action !== "close" && JSON.stringify(bill.items) === JSON.stringify(e.bill?.items)) return e;
            bill.closed = bill.items.every((item) => item.memberIDs.length > 0);
            return { ...e, bill, splits: itemSplit(bill, e.paidBy) };
          }),
        }));
        return { ok: true } as T;
      }

      throw new Error("This action is unavailable in the demo workspace.");
    },
    [data.groups, data.entries, data.settlementRequests],
  );

  const save = useCallback(async (path: string, body: unknown) => {
    await request(path, body);
  }, [request]);

  const myAvatar = data.avatarURL;

  return (
    <LedgerContext.Provider
      value={{
        data,
        user: DEMO_USER,
        userName: "Harris",
        userAvatar: myAvatar,
        demo: true,
        exitDemo: onExit,
        request,
        save,
        refresh: async () => {},
        checking: false,
      }}
    >
      <RoutesBody />
    </LedgerContext.Provider>
  );
}

function SignIn({ onDemo }: { onDemo: () => void }) {
  const node = useRef<HTMLDivElement>(null);
  const [clerkLoaded, setClerkLoaded] = useState(false);

  useEffect(() => {
    const el = node.current;
    if (!el || !window.Clerk) return;
    setClerkLoaded(true);
    const search = new URLSearchParams(location.search);
    if (search.get("demo") === "1") search.delete("demo");
    window.Clerk.mountSignIn(el, {
      routing: "virtual",
      fallbackRedirectUrl: location.pathname + (location.pathname === "/ai" && search.size ? `?${search}` : ""),
    });
    return () => window.Clerk.unmountSignIn(el);
  }, []);

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <SplitLogo size={32} />
          <div>
            <h1 style={{ fontSize: 20, fontWeight: 800, letterSpacing: "-0.03em" }}>Split</h1>
            <p className="muted" style={{ fontSize: 12.5 }}>Split expenses</p>
          </div>
        </div>
        <button className="btn btn-primary" onClick={onDemo}>
          Explore interactive sample workspace
        </button>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <hr style={{ flex: 1, border: 0, borderTop: "1px solid var(--border)" }} />
          <span className="muted" style={{ fontSize: 12 }}>or sign in</span>
          <hr style={{ flex: 1, border: 0, borderTop: "1px solid var(--border)" }} />
        </div>
        <div ref={node} />
        {!clerkLoaded && (
          <p className="muted" style={{ fontSize: 12.5, textAlign: "center" }}>
            Clerk sign-in is unavailable offline. Use the interactive sample workspace above.
          </p>
        )}
      </div>
    </div>
  );
}

function WorkspaceLoading() {
  const { pathname } = useLocation();
  const composing = /\/(new|edit)$/.test(pathname);
  return (
    <div className="workspace-loading" role="status" aria-label="Loading your workspace">
      <div className="loading-sidebar" aria-hidden="true">
        <SplitLogo size={28} />
        {Array.from({ length: 5 }, (_, index) => <div key={index} className="loading-block" />)}
      </div>
      <div className="main-content" aria-hidden="true">
        <div className="loading-title loading-block" />
        <div className="loading-nav loading-block" />
        <div className={composing ? "loading-content expense-layout" : "loading-content"}>
          {Array.from({ length: composing ? 2 : 5 }, (_, index) => (
            <div className="card" key={index}>
              <div className="loading-block" /><div className="loading-block" /><div className="loading-block" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Ledger({ user }: { user: string }) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const alive = useRef(true);

  const request = useCallback(
    <T,>(path: string, body?: unknown, photo = false) => api<T>(path, user, body, photo),
    [user],
  );

  const refresh = useMemo(
    () =>
      singleFlight(async () => {
        setChecking(true);
        try {
          const next = await request<Snapshot>("/v1/snapshot");
          if (next.userID !== user) throw new Error("Sign in again to refresh this account.");
          if (!alive.current) return;
          setData((previous) => mergeSnapshot(previous, next));
          setError("");
        } catch (e) {
          if (alive.current && !isAbort(e))
            setError(e instanceof Error ? e.message : "Refresh failed.");
        } finally {
          if (alive.current) setChecking(false);
        }
      }),
    [request, user],
  );

  useEffect(() => {
    alive.current = true;
    void refresh();
    const focus = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", focus);
    return () => {
      alive.current = false;
      document.removeEventListener("visibilitychange", focus);
    };
  }, [refresh]);

  async function save(path: string, body: unknown) {
    await request(path, body);
    await refresh();
  }

  if (!data) {
    return error ? (
      <div className="auth-page">
        <div className="auth-card" style={{ textAlign: "center" }}>
          <p className="error-banner" role="alert">{error}</p>
          <button className="btn btn-primary" disabled={checking} onClick={() => void refresh()}>
            {checking ? "Retrying…" : "Retry"}
          </button>
        </div>
      </div>
    ) : <WorkspaceLoading />;
  }

  const meMember = data.groups.flatMap((g) => g.members).find((m) => m.userID === user);
  return (
    <LedgerContext.Provider
      value={{
        data,
        user,
        userName: window.Clerk?.user?.fullName || meMember?.name || "You",
        userAvatar: data.avatarURL ?? window.Clerk?.user?.imageUrl ?? null,
        demo: false,
        request,
        save,
        refresh,
        checking,
      }}
    >
      <RoutesBody />
    </LedgerContext.Provider>
  );
}

// Browsers expose the system zone but have no timezone-change event. Refresh
// visible date labels when the clock changes day or the device changes zone.
function viewerClockKey() {
  const now = new Date();
  return [Intl.DateTimeFormat().resolvedOptions().timeZone, now.getTimezoneOffset(), localDay(now)].join("|");
}

function App() {
  const isLocal = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  const wantsDemo = new URLSearchParams(location.search).get("demo") === "1" || (isLocal && new URLSearchParams(location.search).get("demo") !== "0");
  const [demo, setDemo] = useState(wantsDemo);
  const [ready, setReady] = useState(wantsDemo);
  const [user, setUser] = useState("");
  const [, setViewerClock] = useState(viewerClockKey);

  useEffect(() => {
    const refreshClock = () => setViewerClock(viewerClockKey());
    const timer = window.setInterval(refreshClock, 30_000);
    window.addEventListener("focus", refreshClock);
    document.addEventListener("visibilitychange", refreshClock);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshClock);
      document.removeEventListener("visibilitychange", refreshClock);
    };
  }, []);


  useEffect(() => {
    if (demo) return;
    let stop: (() => void) | undefined;
    let active = true;
    async function boot() {
      try {
        if (!window.Clerk) {
          await new Promise<void>((resolve, reject) => {
            const tag = document.querySelector("script[data-clerk-publishable-key]");
            if (!tag) return reject(new Error("Sign-in unavailable."));
            const timeout = setTimeout(() => reject(new Error("Timed out")), 6000);
            tag.addEventListener("load", () => { clearTimeout(timeout); resolve(); }, { once: true });
            tag.addEventListener("error", () => { clearTimeout(timeout); reject(new Error("Failed")); }, { once: true });
          });
        }
        await window.Clerk.load();
        if (!active) return;
        const sync = () => setUser(window.Clerk.user?.id ?? "");
        sync();
        stop = window.Clerk.addListener(sync);
      } catch {
        // Fall through to SignIn which offers sample workspace
      } finally {
        if (active) setReady(true);
      }
    }
    void boot();
    return () => {
      active = false;
      stop?.();
    };
  }, [demo]);

  if (demo) return <DemoLedger onExit={() => { setDemo(false); setReady(false); }} />;
  if (!ready) {
    return (
      <div className="auth-page">
        <p className="muted">Loading Split…</p>
      </div>
    );
  }
  return user ? <Ledger key={user} user={user} /> : <SignIn onDemo={() => setDemo(true)} />;
}

startAppearance();
if (location.hostname === "split-api.yoinklabs.dev") {
  location.replace("https://split.yoinklabs.dev" + location.pathname + location.search + location.hash);
} else {
  createRoot(document.getElementById("root")!).render(
    <BrowserRouter>
      <App />
    </BrowserRouter>,
  );
}
