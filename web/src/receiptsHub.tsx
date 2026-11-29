import { instantText } from "./dates";
import { useHomeMoney } from "./homeMoney";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type ClipboardEventHandler } from "react";
import { Link } from "react-router-dom";
import { useLedger } from "./context";
import {
  grossItems,
  itemPortions,
  MAX_RECEIPTS,
  memberName,
  moneyCompact,
  receiptPhoto,
  shortDate,
  type Expense,
  type Group,
  type InboxReceipt,
} from "./data";
import { Picker } from "./picker";
import { Avatar, CategoryIcon } from "./ui";

const FRACTION_STEPS = [50, 100, 150, 200, 250, 300, 400];
const formatShare = (w: number) => `${w / 100}x`;

function ReceiptDialog({ title, onClose, onPaste, children }: {
  title: string; onClose: () => void; onPaste?: ClipboardEventHandler<HTMLDialogElement>; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
  }, []);
  return <dialog className="receipt-dialog" ref={dialog} aria-label={title} onClose={onClose} onPaste={onPaste}>
    <header><h3>{title}</h3><button type="button" className="btn btn-icon" aria-label="Close dialog" onClick={() => dialog.current?.close()}>×</button></header>
    {children}
  </dialog>;
}

/** Loads one receipt photo through the signed-in request helper and hands back an object URL. */
function useReceiptImage(path: string | null) {
  const { request } = useLedger();
  const [state, setState] = useState<{ url: string; failed: boolean }>({ url: "", failed: false });
  useEffect(() => {
    setState({ url: "", failed: false });
    if (!path) return;
    let alive = true;
    let obj = "";
    request<Blob>(path, undefined, true)
      .then((blob) => {
        if (!alive) return;
        obj = URL.createObjectURL(blob);
        setState({ url: obj, failed: false });
      })
      .catch(() => {
        if (alive) setState({ url: "", failed: true });
      });
    return () => {
      alive = false;
      if (obj) URL.revokeObjectURL(obj);
    };
  }, [request, path]);
  return { ...state, fail: () => setState({ url: "", failed: true }) };
}

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);
const receiptCount = (e: Expense) => e.receiptIDs?.length ?? 0;

/** Expenses in the group that can take one more receipt photo, newest first. */
function receiptTargets(entries: Expense[], except?: string) {
  return entries
    .filter((e) => e.kind === "expense" && !e.combinedCount && e.id !== except && receiptCount(e) < MAX_RECEIPTS)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

function ExpenseChoice({
  label,
  entries,
  value,
  onChange,
  disabled,
  placeholder = "Choose an expense…",
}: {
  label: string;
  entries: Expense[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const homeMoney = useHomeMoney();
  const options = [
    { value: "", label: placeholder },
    ...entries.map((e) => ({
      value: e.id,
      label: `${e.title} · ${shortDate(e.createdAt)} · ${homeMoney.entry(e)}${receiptCount(e) ? ` · ${receiptCount(e)}/${MAX_RECEIPTS} photos` : ""}`,
    })),
  ];
  return <Picker disabled={disabled} label={label} value={value} options={options} onChange={onChange} search={entries.length > 6} />;
}

function ReceiptViewer({
  entry,
  entries,
  onMoved,
}: {
  entry: Expense;
  entries: Expense[];
  onMoved: () => void;
}) {
  const { save } = useLedger();
  const receiptIDs = entry.receiptIDs ?? [];
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [moving, setMoving] = useState(false);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = Math.min(page, Math.max(0, receiptIDs.length - 1));
  const photoID = receiptIDs[current];
  const image = useReceiptImage(photoID ? `/v1/entries/${entry.id}/receipts/${photoID}` : null);
  const targets = receiptTargets(entries, entry.id);

  async function move(to: string | null) {
    if (!photoID || busy) return;
    setBusy(true);
    setError("");
    try {
      await save(`/v1/entries/${entry.id}/receipts/${photoID}/move`, { entryID: to });
      setMoving(false);
      setTarget("");
      setPage(0);
      onMoved();
    } catch (error) {
      setError(errorText(error, "Could not move the receipt."));
    } finally {
      setBusy(false);
    }
  }

  if (!receiptIDs.length) {
    return (
      <div className="photo-stage">
        <div className="photo-toolbar">
          <strong>Receipt photo</strong>
          <span className="muted">None attached</span>
        </div>
        <div className="photo-viewport photo-empty">
          <div className="photo-empty-copy">
            <p className="muted">No photo attached to this expense yet.</p>
            <p className="muted">
              Pair one from the receipts inbox, upload one when editing the expense, or push one via Split MCP.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="photo-stage">
      <div className="photo-toolbar">
        <div className="photo-toolbar-left">
          <strong>
            Receipt{receiptIDs.length > 1 ? ` ${current + 1}/${receiptIDs.length}` : ""}
          </strong>
          {receiptIDs.length > 1 && (
            <div className="photo-pager">
              <button type="button" className="btn btn-xs" aria-label="Previous photo" disabled={current === 0} onClick={() => setPage(current - 1)}>
                ‹
              </button>
              <button
                type="button"
                className="btn btn-xs"
                aria-label="Next photo"
                disabled={current >= receiptIDs.length - 1}
                onClick={() => setPage(current + 1)}
              >
                ›
              </button>
            </div>
          )}
        </div>
        <div className="photo-toolbar-right">
          <div className="photo-zoom-group" role="group" aria-label="Zoom">
            <button type="button" className="btn btn-xs" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))}>
              −
            </button>
            <button type="button" className="btn btn-xs photo-zoom-pct mono" title="Reset zoom" onClick={() => setZoom(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" className="btn btn-xs" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.2).toFixed(1)))}>
              +
            </button>
          </div>
          {!entry.combinedCount && <button type="button" className="btn btn-xs" aria-expanded={moving} disabled={busy} onClick={() => { setMoving(!moving); setError(""); }}>
            Move…
          </button>}
        </div>
      </div>
      {moving && (
        <div className="receipt-move">
          <p>Move this photo to another expense in the group, or back to the receipts inbox.</p>
          <ExpenseChoice label="Move receipt to" entries={targets} value={target} onChange={setTarget} />
          <div className="receipt-move-actions">
            <button type="button" className="btn btn-sm btn-primary" disabled={busy || !target} onClick={() => void move(target)}>
              {busy ? "Moving…" : "Move"}
            </button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void move(null)}>
              Back to inbox
            </button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setMoving(false)}>
              Cancel
            </button>
          </div>
          {error && <p className="error-banner" role="alert">{error}</p>}
        </div>
      )}
      <div className="photo-viewport">
        {image.url ? (
          <img src={image.url} alt="Receipt" style={{ transform: `scale(${zoom})` }} onError={image.fail} />
        ) : image.failed ? (
          <p className="muted">Could not load receipt photo.</p>
        ) : (
          <p className="muted">Loading receipt…</p>
        )}
      </div>
    </div>
  );
}

function InboxTile({
  g,
  receipt,
  entries,
  mine,
  busy,
  onPair,
  onDelete,
}: {
  g: Group;
  receipt: InboxReceipt;
  entries: Expense[];
  mine: boolean;
  busy: boolean;
  onPair: (entryID: string) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const image = useReceiptImage(`/v1/groups/${g.id}/receipts/${receipt.id}`);
  const [zoomed, setZoomed] = useState(false);
  return (
    <li className="inbox-tile">
      <div className="inbox-tile-row">
        <button type="button" className="inbox-thumb" aria-label="View receipt photo" onClick={() => setZoomed(true)} disabled={!image.url}>
          {image.url ? <img src={image.url} alt="" width="74" height="86" onError={image.fail} /> : <span>{image.failed ? "No preview" : "Loading…"}</span>}
        </button>
        <div className="inbox-tile-body">
          <div className="inbox-meta"><strong>{receipt.note?.trim() || "Receipt photo"}</strong>
            <span className="muted">{memberName(g, receipt.uploadedBy)} · {instantText(receipt.createdAt)}</span></div>
          <div className="receipt-move-actions">
            {entries.length ? <ExpenseChoice label="Pair with expense" entries={entries} value="" disabled={busy}
              placeholder={busy ? "Pairing…" : "Pair with expense…"} onChange={id => { if (id) void onPair(id).catch(() => {}); }} />
              : <span>No expenses available to pair</span>}
            {mine && <button type="button" className="btn btn-xs btn-ghost" disabled={busy} onClick={() => void onDelete()}>Delete</button>}
          </div>
        </div>
      </div>
      {zoomed && image.url && <ReceiptDialog title={receipt.note || "Receipt photo"} onClose={() => setZoomed(false)}>
        <img className="receipt-full-photo" src={image.url} alt="Unpaired receipt" />
      </ReceiptDialog>}
    </li>
  );
}

/** Receipts uploaded to the group before anyone has paired them with an expense. */
function ReceiptsInbox({
  g,
  entries,
  receipts,
  loading,
  reload,
  onPaired,
}: {
  g: Group;
  entries: Expense[];
  receipts: InboxReceipt[];
  loading: boolean;
  reload: () => Promise<void>;
  onPaired: (entryID: string) => void;
}) {
  const { request, save, user } = useLedger();
  const me = g.members.find((m) => m.userID === user && !m.removed);
  const [busyID, setBusyID] = useState("");
  const [uploading, setUploading] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const uploadPending = useRef(false);
  const targets = receiptTargets(entries);

  async function upload(files: File[]) {
    if (!files.length || uploadPending.current) return;
    uploadPending.current = true;
    setNotice("");
    setUploading(true);
    setError("");
    let added = 0;
    try {
      for (const file of files.slice(0, MAX_RECEIPTS)) {
        const { id, data } = await receiptPhoto(file);
        await request(`/v1/groups/${g.id}/receipts`, { id, data, ...(note.trim() ? { note: note.trim().slice(0, 200) } : {}) });
        added++;
      }
      setNote("");
      setAdding(false);
      setExpanded(true);
      const count = Math.min(files.length, MAX_RECEIPTS);
      setNotice(count === 1 ? "Photo added. Choose an expense to pair it." : `${count} photos added. Choose their expenses below.`);
      if (files.length > MAX_RECEIPTS) setError(`Uploaded the first ${MAX_RECEIPTS} photos.`);
    } catch (error) {
      const reason = errorText(error, "Try choosing the photo again.");
      setError(`${added ? `${added} already uploaded. ` : ""}${files[added].name || "Receipt photo"}: ${reason}`);
      if (added) setExpanded(true);
    } finally {
      if (input.current) input.current.value = "";
      await reload();
      uploadPending.current = false;
      setUploading(false);
    }
  }

  async function pair(receipt: InboxReceipt, entryID: string) {
    setBusyID(receipt.id);
    setError("");
    try {
      await save(`/v1/groups/${g.id}/receipts/${receipt.id}/pair`, { entryID });
      await reload();
      setNotice("Photo paired with the expense.");
      onPaired(entryID);
    } catch (error) {
      setError(errorText(error, "Could not pair the receipt."));
      throw error;
    } finally {
      setBusyID("");
    }
  }

  async function remove(receipt: InboxReceipt) {
    if (!window.confirm("Delete this receipt photo from the inbox?")) return;
    setBusyID(receipt.id);
    setError("");
    try {
      await request(`/v1/groups/${g.id}/receipts/${receipt.id}/delete`, {});
      await reload();
    } catch (error) {
      setError(errorText(error, "Could not delete the receipt."));
    } finally {
      setBusyID("");
    }
  }

  return <section aria-label="Receipt photos" className="receipt-tools">
    <header className="receipt-tools-head">
      <h2>Receipts</h2>
      <div className="receipt-tools-actions">
        <button type="button" className="btn" aria-expanded={expanded} disabled={loading} onClick={() => setExpanded(!expanded)}>
          {loading ? "Loading…" : `Unpaired (${receipts.length})`}
        </button>
        <button type="button" className="btn btn-primary" disabled={uploading} onClick={() => { setError(""); setAdding(true); }}>
          {uploading ? "Uploading…" : "+ Add photos"}
        </button>
      </div>
    </header>
    <div role="status" className="receipt-notice">{notice}</div>
    {error && !adding && <p className="error-banner" role="alert">{error}</p>}
    {expanded && (receipts.length ? <ul className="inbox-grid">
      {receipts.map(r => <InboxTile key={r.id} g={g} receipt={r} entries={targets} mine={r.uploadedBy === me?.id}
        busy={Boolean(busyID)} onPair={entryID => pair(r, entryID)} onDelete={() => remove(r)} />)}
    </ul> : <p className="inbox-empty muted">No photos waiting to be paired.</p>)}
    {adding && <ReceiptDialog title="Add receipt photos" onClose={() => setAdding(false)} onPaste={event => {
      const files = Array.from(event.clipboardData.files);
      if (files.length) { event.preventDefault(); void upload(files); }
    }}>
      <div className="receipt-upload-form" onDragOver={event => event.preventDefault()}
        onDrop={event => { event.preventDefault(); void upload(Array.from(event.dataTransfer.files)); }}>
        <label className="field">Note (optional)
          <input type="text" name="receipt-note" value={note} maxLength={200} placeholder="Dinner at…"
            onChange={event => setNote(event.target.value)} disabled={uploading} autoComplete="off" />
        </label>
        <div className="receipt-drop" tabIndex={0}>
          <strong>Drop or paste photos here</strong><span className="muted">Up to {MAX_RECEIPTS} images at a time</span>
          <input ref={input} type="file" accept="image/*" multiple hidden disabled={uploading}
            onChange={event => void upload(Array.from(event.currentTarget.files ?? []))} />
          <button type="button" className="btn btn-primary" disabled={uploading} onClick={() => input.current?.click()}>
            {uploading ? "Uploading…" : "Choose photos"}
          </button>
        </div>
        {error && <p className="error-banner" role="alert">{error}</p>}
      </div>
    </ReceiptDialog>}
  </section>;

}

export function ReceiptsHub({
  g,
  entries,
  initialEntryID,
}: {
  g: Group;
  entries: Expense[];
  initialEntryID?: string | null;
}) {
  const { save, user, request, demo } = useLedger();
  const homeMoney = useHomeMoney();
  const [inbox, setInbox] = useState<InboxReceipt[]>([]);
  const [inboxLoading, setInboxLoading] = useState(true);
  const [inboxError, setInboxError] = useState("");
  const reloadInbox = useCallback(async () => {
    try {
      const { receipts } = await request<{ receipts: InboxReceipt[] }>(`/v1/groups/${g.id}/receipts`);
      setInbox(receipts);
      setInboxError("");
    } catch (error) {
      setInboxError(errorText(error, "Could not load the receipts inbox."));
    } finally {
      setInboxLoading(false);
    }
  }, [request, g.id]);
  useEffect(() => {
    void reloadInbox();
  }, [reloadInbox]);
  const receiptEntries = entries.filter((e) => e.bill || (e.receiptIDs && e.receiptIDs.length > 0));
  const [selectedID, setSelectedID] = useState(initialEntryID ?? "");
  const [busyKey, setBusyKey] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [viewingPhoto, setViewingPhoto] = useState(false);
  const [adjustingShares, setAdjustingShares] = useState(false);
  const [editingPeople, setEditingPeople] = useState(false);
  const [peopleChanges, setPeopleChanges] = useState<Record<string, string>>({});
  const [closingOpen, setClosingOpen] = useState(false);
  const [closeMembers, setCloseMembers] = useState<string[]>(() =>
    g.members.filter((m) => !m.removed).map((m) => m.id),
  );

  const [query, setQuery] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pane = list.current;
    if (!pane) return;
    const measure = () => pane.style.setProperty("--list-space", Math.max(156, window.innerHeight - Math.max(0, pane.getBoundingClientRect().top) - 12) + "px");
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane.closest(".receipts-page")!.querySelector(".receipt-tools")!);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [Boolean(receiptEntries.length)]);
  const sections = [
    { title: "Needs assignment", status: (e: Expense) => `${e.bill?.items.filter((i) => !i.memberIDs.length).length} unassigned`, entries: receiptEntries.filter((e) => e.bill && !e.bill.closed && e.bill.items.some((i) => !i.memberIDs.length)) },
    { title: "Open", status: () => "All items assigned", entries: receiptEntries.filter((e) => e.bill && !e.bill.closed && e.bill.items.every((i) => i.memberIDs.length)) },
    { title: "Closed", status: () => "Closed", entries: receiptEntries.filter((e) => e.bill?.closed) },
    { title: "Paired photos", status: () => "Direct split", entries: receiptEntries.filter((e) => !e.bill) },
  ];

  const needle = query.trim().toLocaleLowerCase();
  const matches = sections.flatMap(section => section.entries.filter(e => !needle ||
    [e.title, section.title, shortDate(e.createdAt), memberName(g, e.paidBy), ...(e.bill?.items.map(i => i.title) ?? [])]
      .some(text => text.toLocaleLowerCase().includes(needle))));
  const selectedIndex = Math.max(0, matches.findIndex(e => e.id === selectedID));
  const selected = matches[selectedIndex];
  const pageSize = 10;
  const page = Math.floor(selectedIndex / pageSize);
  const pages = Math.ceil(matches.length / pageSize);
  const visible = matches.slice(page * pageSize, (page + 1) * pageSize);
  useEffect(() => { list.current?.querySelector(".receipts-list-scroll")?.scrollTo(0, 0); }, [page, query]);

  const inboxPanel = (
    <>
      {inboxError && <p className="error-banner" role="alert">{inboxError}</p>}
      <ReceiptsInbox g={g} entries={entries} receipts={inbox} loading={inboxLoading} reload={reloadInbox}
        onPaired={(entryID) => { setQuery(""); selectReceipt(entryID); }} />
    </>
  );

  if (!receiptEntries.length) {
    return (
      <div className="receipts-page">
        {inboxPanel}
        <section className="card card-pad receipt-empty">
          <h3>No paired receipts yet</h3>
          <p className="muted">Pair a photo with an expense or add an itemized receipt to assign individual items.</p>
          <Link className="btn btn-primary" to={`/g/${g.id}/new?receipt=1`}>
            + Add itemized receipt
          </Link>
        </section>
      </div>
    );
  }

  const amountText = (cents: number) => moneyCompact(cents, selected.currency);
  const bill = selected?.bill;
  const gross = bill ? grossItems(bill) : [];
  const assignedTotals = new Map<string, number>();
  for (const item of gross.filter(item => item.memberIDs.length)) {
    for (const {memberID, amount} of itemPortions(item, selected.paidBy)) {
      assignedTotals.set(memberID, (assignedTotals.get(memberID) ?? 0) + amount);
    }
  }
  const unclaimedItems = gross.filter((i) => !i.memberIDs.length);
  const unclaimedTotal = unclaimedItems.reduce((s, i) => s + i.gross, 0);
  const payer = selected ? g.members.find((m) => m.id === selected.paidBy) : undefined;
  const activeMembers = g.members.filter((m) => !m.removed);
  const canClaim = demo || activeMembers.some((m) => m.userID === user);
  const canClose = canClaim && Boolean(bill && !bill.closed) &&
    Boolean(payer?.userID === user || (!payer?.userID && selected?.editable));

  async function updateClaim(
    entry: Expense,
    item: NonNullable<Expense["bill"]>["items"][number],
    nextMemberIDs: string[],
    nextShares: Record<string, number>,
  ) {
    setSelectedID(entry.id);
    setBusyKey(item.id);
    setError("");
    try {
      await save(`/v1/entries/${entry.id}/claim`, {
        itemID: item.id,
        original: item.memberIDs,
        memberIDs: nextMemberIDs,
        shares: nextShares,
        mergeEdits: true,
      });
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not save the claim.");
    } finally {
      setBusyKey("");
    }
  }

  function toggleMember(entry: Expense, item: NonNullable<Expense["bill"]>["items"][number], mid: string) {
    const has = item.memberIDs.includes(mid);
    const nextIDs = has ? item.memberIDs.filter((id) => id !== mid) : [...item.memberIDs, mid];
    void updateClaim(entry, item, nextIDs, {});
  }

  function stepShare(entry: Expense, item: NonNullable<Expense["bill"]>["items"][number], mid: string, delta: number) {
    const current = item.shares?.[mid] ?? 100;
    const idx = FRACTION_STEPS.indexOf(current);
    const next =
      idx >= 0
        ? FRACTION_STEPS[Math.max(0, Math.min(FRACTION_STEPS.length - 1, idx + delta))]
        : Math.max(1, Math.min(100_000, current + delta * 50));
    if (next !== current) void updateClaim(entry, item, item.memberIDs, { [mid]: next });
  }

  async function copyReminder() {
    if (!selected || !bill) return;
    const lines = unclaimedItems.map((i) => `• ${i.title} (${moneyCompact(i.gross, selected.currency)} incl. tax/tip)`);
    const url = new URL(window.location.href);
    url.searchParams.set("receipt", selected.id);
    const text = `Hey! ${unclaimedItems.length} item${unclaimedItems.length === 1 ? "" : "s"} (${moneyCompact(unclaimedTotal, selected.currency)}) still need to be claimed on "${selected.title}" (${g.name}):\n${lines.join("\n")}\nClaim here: ${url}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setError("Could not copy the reminder.");
    }
  }

  async function manageReceipt(id: string, action: string, payload: unknown) {
    setSelectedID(id);
    setBusyKey(id);
    setError("");
    try {
      await save(`/v1/entries/${id}/${action}`, payload);
      setEditingPeople(false);
    } catch (error) {
      setError(errorText(error, "Could not update the receipt."));
    } finally {
      setBusyKey("");
    }
  }

  function selectReceipt(id: string) {
    setAdjustingShares(false);
    setViewingPhoto(false);
    setEditingPeople(false);
    setSelectedID(id);
    setClosingOpen(false);
    setError("");
    setCopied(false);
  }

  return (
    <div className="receipts-page">
      {inboxPanel}
      <div className="receipts-hub">
        {/* Left Pane: Receipts List */}
        <div className="card receipts-list-pane" ref={list}>
          <label className="receipt-search field">Search receipts
            <input type="search" value={query} disabled={Boolean(busyKey)} onChange={event => { setQuery(event.target.value); selectReceipt(""); }} />
          </label>
          <div className="receipts-list-scroll">
            {sections.map(section => ({ ...section, entries: section.entries.filter(e => visible.includes(e)) })).filter(section => section.entries.length).map((section) => (
              <section className="receipts-list-group" key={section.title}>
                <div className="receipts-list-subhead">
                  <h3>{section.title}</h3>
                  <span className="tag">{section.entries.length}</span>
                </div>
                {section.entries.map((e) => (
                  <button key={e.id} type="button"
                    className={"receipt-list-item" + (selected?.id === e.id ? " active" : "")}
                    aria-pressed={selected?.id === e.id}
                    disabled={Boolean(busyKey)} onClick={() => selectReceipt(e.id)}>
                    <span className="receipt-list-top">
                      <strong>{e.title}</strong>
                      <span className="num">{homeMoney.entry(e)}</span>
                    </span>
                    <span className="receipt-list-sub muted">{section.status(e)} · {shortDate(e.createdAt)}</span>

                  </button>
                ))}
              </section>
            ))}
            {!matches.length && <p className="receipt-search muted">No matching receipts.</p>}
          </div>
          <nav className="receipt-pages" aria-label="Receipt pages">
            <button className="btn btn-xs" disabled={Boolean(busyKey) || page === 0} onClick={() => selectReceipt(matches[(page - 1) * pageSize].id)}>Previous</button>
            <span role="status">{pages ? `Page ${page + 1} of ${pages}` : "0 results"}</span>
            <button className="btn btn-xs" disabled={Boolean(busyKey) || page + 1 >= pages} onClick={() => selectReceipt(matches[(page + 1) * pageSize].id)}>Next</button>
          </nav>
        </div>

        {selected && (
          <div className="card receipts-detail-pane">
            <div className="receipt-detail-head">
              <CategoryIcon category={selected.category} />
              <div><h3>{selected.title}</h3><p className="muted">{shortDate(selected.createdAt)} · Paid by {memberName(g, selected.paidBy)}</p></div>
              <strong className="receipt-amount">{homeMoney.entry(selected)}</strong>
            </div>
            <ReceiptViewer key={selected.id} entry={selected} entries={entries} onMoved={() => void reloadInbox()} />
            <div className="receipt-management-actions">
              {receiptCount(selected) > 0 && <button type="button" className="btn btn-sm" onClick={() => setViewingPhoto(true)}>View photo{receiptCount(selected) > 1 ? `s (${receiptCount(selected)})` : ""}</button>}
              {canClaim && (bill || !selected.combinedCount) && <>
                {bill?.closed && <button type="button" className="btn btn-sm" disabled={Boolean(busyKey)}
                  onClick={() => void manageReceipt(selected.id, "reopen", {})}>Reopen receipt</button>}
                <button type="button" className="btn btn-sm" disabled={Boolean(busyKey)} aria-expanded={editingPeople}
                  onClick={() => { setEditingPeople(!editingPeople); setPeopleChanges({}); }}>Edit people</button>
                {bill && <button type="button" className="btn btn-sm" aria-pressed={adjustingShares} onClick={() => setAdjustingShares(!adjustingShares)}>Adjust shares</button>}
              </>}
              <span className="receipt-state">{bill?.closed ? "Closed" : bill ? `${gross.length - unclaimedItems.length} of ${gross.length} items assigned` : "Paired photo"}</span>
            </div>
            {editingPeople && (
              <form className="receipts-close-bar receipt-edit-people" onSubmit={(event) => {
                event.preventDefault();
                const ids = (action: string) => Object.keys(peopleChanges).filter((id) => peopleChanges[id] === action);
                void manageReceipt(selected.id, "receipt-people", { add: ids("add"), remove: ids("remove") });
              }}>
                <p className="muted">{bill ? "Apply changes to every item. Edit individual items below." : "Changing people gives everyone an equal share."}</p>
                <div className="receipt-people-scroll">
                {g.members.filter((m) => !m.removed || selected.splits.some((s) => s.memberID === m.id)).map((m) => (
                  <label className="receipt-person-edit" key={m.id}>
                    <span><Avatar name={m.name} avatarURL={m.avatarURL} size={22} /> {m.name}</span>
                    <select aria-label={`Change ${m.name}’s assignment`} value={peopleChanges[m.id] ?? ""} onChange={(event) => setPeopleChanges({ ...peopleChanges, [m.id]: event.target.value })}>
                      <option value="">Keep as is</option>
                      {!m.removed && <option value="add">Add</option>}
                      <option value="remove">Remove</option>
                    </select>
                  </label>
                ))}
                </div>
                <button className="btn btn-sm btn-primary" disabled={Boolean(busyKey) || !Object.values(peopleChanges).some(Boolean)}>Save people</button>
              </form>
            )}

            {error && <p className="error-banner" role="alert" style={{ margin: "10px 14px 0" }}>{error}</p>}

            {bill && !bill.closed && (unclaimedItems.length > 0 || canClose) && (
              <div className="receipts-alert-bar">
                <div>
                  <strong className="warn">
                    {unclaimedItems.length ? `${unclaimedItems.length} unclaimed · ${amountText(unclaimedTotal)}` : "All items claimed"}
                  </strong>
                  {unclaimedItems.length > 0 && <p className="muted">
                    Sitting on {memberName(g, selected.paidBy)} until claimed.
                  </p>}
                </div>
                <div className="receipt-move-actions">
                  {unclaimedItems.length > 0 && <button type="button" className="btn btn-xs" onClick={copyReminder}>
                    {copied ? "Copied!" : "Copy reminder"}
                  </button>}
                  {canClose && (
                    <button type="button" className="btn btn-xs btn-primary" disabled={Boolean(busyKey)} onClick={() => {
                      setCloseMembers(activeMembers.map((m) => m.id));
                      setClosingOpen(!closingOpen);
                    }}>
                      Close receipt
                    </button>
                  )}
                </div>
              </div>
            )}

            {closingOpen && canClose && (
              <div className="receipts-close-bar">
                <p style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 8 }}>
                  {unclaimedItems.length ? "Split remaining open items evenly across:" : "Confirm the final item allocations."}
                </p>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                  {unclaimedItems.length > 0 && activeMembers.map((m) => (
                    <label key={m.id} className="check" style={{ fontSize: 12.5 }}>
                      <input
                        type="checkbox"
                        checked={closeMembers.includes(m.id)}
                        onChange={(e) =>
                          setCloseMembers(
                            e.target.checked
                              ? [...closeMembers, m.id]
                              : closeMembers.filter((id) => id !== m.id),
                          )
                        }
                      />
                      {m.name}
                    </label>
                  ))}
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={Boolean(busyKey) || (unclaimedItems.length > 0 && !closeMembers.length)}
                    onClick={async () => {
                      setBusyKey(selected.id);
                      setError("");
                      try {
                        await save(`/v1/entries/${selected.id}/close`, { memberIDs: unclaimedItems.length ? closeMembers : [] });
                        setClosingOpen(false);
                      } catch (error) {
                        setError(error instanceof Error ? error.message : "Could not close the receipt.");
                      } finally {
                        setBusyKey("");
                      }
                    }}
                  >
                    Confirm & close receipt
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => setClosingOpen(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {bill ? (
              <>
                <div className="receipts-items-scroll"><h3 className="breakdown-title">Item assignments</h3>
                  {gross.map((item) => {
                    const isOpen = !item.memberIDs.length;
                    const portions = itemPortions(item, selected.paidBy);
                    return (
                      <div key={item.id} className={"claim-item" + (isOpen && !bill.closed ? " unclaimed" : "")}>
                        <div className="claim-item-top">
                          <div>
                            <strong style={{ fontSize: 13.5 }}>{item.title}</strong>
                            {!isOpen && <span className="tag">{item.memberIDs.length === 1 ? "Sole" : "Shared"}</span>}
                            {isOpen && (
                              <span className="tag tag-warn" style={{ marginLeft: 8 }}>
                                Unassigned
                              </span>
                            )}
                          </div>
                          <div style={{ textAlign: "right" }}>
                            <strong className="num" style={{ fontSize: 13.5 }}>
                              {amountText(item.amount)}
                            </strong>
                            {item.gross !== item.amount && (
                              <div className="muted num" style={{ fontSize: 11 }}>
                                {amountText(item.gross)} w/ tax & tip
                              </div>
                            )}
                          </div>
                        </div>

                        {item.memberIDs.length > 0 && <ul className="assignment-portions">
                          {item.memberIDs.map(id => <li key={id}>
                            <span>{memberName(g, id)}</span>
                            <b className="num">{amountText(portions.reduce((sum, p) => sum + (p.memberID === id ? p.amount : 0), 0))}</b>
                          </li>)}
                        </ul>}
                        {canClaim && <details key={String(adjustingShares)} open={adjustingShares || undefined}>
                          <summary>Change assignments</summary>
                        <div className="claim-pills">
                          {g.members.filter((m) => !m.removed || item.memberIDs.includes(m.id)).map((m) => {
                            const claimed = item.memberIDs.includes(m.id);
                            const weight = item.shares?.[m.id] ?? 100;
                            return (
                              <div
                                key={m.id}
                                className={"claim-pill" + (claimed ? " on" : "")}
                                style={{ opacity: busyKey === item.id ? 0.6 : 1 }}
                              >
                                <button
                                  type="button"
                                  aria-pressed={claimed}
                                  disabled={!canClaim || Boolean(busyKey)}
                                  onClick={() => toggleMember(selected, item, m.id)}
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: 5,
                                    border: 0,
                                    background: "transparent",
                                    padding: 0,
                                    cursor: canClaim ? "pointer" : "default",
                                    color: "inherit",
                                    fontWeight: "inherit",
                                  }}
                                >
                                  <Avatar name={m.name} avatarURL={m.avatarURL} size={20} />
                                  <span>{m.name}</span>
                                </button>
                                {claimed && canClaim && adjustingShares && !item.roundingSeats && (
                                  <span className="qty-stepper" title="Adjust fractional share">
                                    <button
                                      type="button"
                                      aria-label={`Decrease ${m.name} share`}
                                      disabled={Boolean(busyKey) || weight === FRACTION_STEPS[0]}
                                      onClick={() => stepShare(selected, item, m.id, -1)}
                                    >
                                      −
                                    </button>
                                    <span>{formatShare(weight)}</span>
                                    <button
                                      type="button"
                                      aria-label={`Increase ${m.name} share`}
                                      disabled={Boolean(busyKey) || weight === FRACTION_STEPS.at(-1) || weight === 100_000}
                                      onClick={() => stepShare(selected, item, m.id, 1)}
                                    >
                                      +
                                    </button>
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                        </details>}
                      </div>
                    );
                  })}
                </div>

                <div className="receipts-total-foot">
                  <h3>Assigned totals</h3>
                  {Array.from(assignedTotals, ([id, amount]) => <div key={id}><span>{memberName(g, id)}</span><b className="num">{amountText(amount)}</b></div>)}
                  {unclaimedItems.length > 0 && <div><span>Unassigned</span><b className="num">{amountText(unclaimedTotal)}</b></div>}
                  <div>
                    <span className="muted">Tax (proportional)</span>
                    <b className="num">{amountText(bill.tax)}</b>
                  </div>
                  <div>
                    <span className="muted">Tip (proportional)</span>
                    <b className="num">{amountText(bill.tip)}</b>
                  </div>
                  <div className="receipts-total-row">
                    <strong>Receipt total</strong>
                    <strong className="num">{amountText(selected.amount)}</strong>
                  </div>
                </div>
              </>
            ) : (
              <div className="receipts-items-scroll" style={{ padding: 16 }}>
                <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
                  Expense-level split. Individual item assignments were not recorded.
                </p>
                <div className="panel">
                  {selected.splits.map((s) => (
                    <div className="row" key={s.memberID}>
                      <span>{memberName(g, s.memberID)}</span>
                      <b className="num">{amountText(s.amount)}</b>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        {selected && viewingPhoto && <ReceiptDialog title={selected.title} onClose={() => setViewingPhoto(false)}>
          <ReceiptViewer key={selected.id} entry={selected} entries={entries} onMoved={() => { setViewingPhoto(false); void reloadInbox(); }} />
        </ReceiptDialog>}
      </div>
    </div>
  );
}
