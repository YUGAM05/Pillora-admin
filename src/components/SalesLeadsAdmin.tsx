"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import api from "@/lib/api";
import {
    Megaphone,
    Send,
    Upload,
    Download,
    Search,
    X,
    LoaderCircle,
    MessageCircle,
    Phone,
    MapPin,
    Building2,
    CalendarCheck,
    Ban,
    Inbox,
    FlaskConical,
    ChevronLeft,
    ChevronRight,
    TriangleAlert,
    RefreshCw,
    Save,
    Users,
    Clock,
} from "lucide-react";

/**
 * Admin > Sales leads: WhatsApp outreach to doctors and clinics.
 * Backend: /api/admin/sales/* (Pillora-backend src/routes/salesRoutes.ts).
 */

type Status = "new" | "sent" | "interested" | "warm" | "opted_out" | "booked";

type Lead = {
    _id: string;
    name: string;
    clinicName?: string;
    city?: string;
    phone: string;
    source?: string;
    status: Status;
    lastSentAt?: string;
    followupSentAt?: string;
    lastReplyText?: string;
    lastReplyAt?: string;
    notes?: string;
    queuedKind?: "invite" | "followup" | null;
    lastError?: string;
    unreadReply?: boolean;
    createdAt?: string;
};

type Message = {
    _id: string;
    direction: "in" | "out";
    type: string;
    template?: string;
    body?: string;
    status?: string;
    error?: string;
    createdAt: string;
};

type Stats = {
    total: number;
    byStatus: Record<Status, number>;
    sentToday: number;
    dailyCap: number;
    queued: number;
    remainingToday: number;
    unreadReplies: number;
    withErrors: number;
    dryRun: boolean;
};

type ImportReport = { totalRows: number; imported: number; duplicates: number; invalid: number; problems: { row: number; reason: string }[] };

const STATUS_META: Record<Status, { label: string; cls: string }> = {
    new: { label: "New", cls: "border-slate-200 bg-slate-50 text-slate-600" },
    sent: { label: "Invite sent", cls: "border-blue-200 bg-blue-50 text-blue-700" },
    warm: { label: "Warm", cls: "border-amber-200 bg-amber-50 text-amber-700" },
    interested: { label: "Interested", cls: "border-emerald-200 bg-emerald-50 text-emerald-700" },
    booked: { label: "Demo booked", cls: "border-violet-200 bg-violet-50 text-violet-700" },
    opted_out: { label: "Opted out", cls: "border-rose-200 bg-rose-50 text-rose-700" },
};

const FILTERS: { id: string; label: string }[] = [
    { id: "", label: "All" },
    { id: "new", label: "New" },
    { id: "sent", label: "Invite sent" },
    { id: "interested", label: "Interested" },
    { id: "warm", label: "Warm" },
    { id: "booked", label: "Booked" },
    { id: "opted_out", label: "Opted out" },
    { id: "unread", label: "Unread replies" },
];

const SAMPLE_CSV = "name,clinic_name,city,phone\nDr. Anil Shah,Shah Clinic,Ahmedabad,9876543210\nDr. Priya Patel,Patel Children's Hospital,Surat,+91 98250 12345\n";

const PAGE_SIZE = 25;

const fmtDate = (d?: string) =>
    d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

const errMsg = (e: any, fallback: string) => e?.response?.data?.message || fallback;

/** Can this lead be sent the demo invite? (same rule as the backend) */
const canInvite = (l: Lead) => l.status !== "opted_out" && l.status !== "booked" && !l.lastSentAt && !l.queuedKind;

function StatusBadge({ status }: { status: Status }) {
    const m = STATUS_META[status] || STATUS_META.new;
    return <span className={`ui-badge ${m.cls}`}>{m.label}</span>;
}

function Stat({ label, value, sub, tone = "text-slate-900" }: { label: string; value: React.ReactNode; sub?: string; tone?: string }) {
    return (
        <div className="ui-card p-4">
            <p className="text-[13px] font-medium leading-snug text-slate-500">{label}</p>
            <p className={`mt-1 text-2xl font-bold tracking-tight ${tone}`}>{value}</p>
            {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
        </div>
    );
}

export default function SalesLeadsAdmin() {
    const [stats, setStats] = useState<Stats | null>(null);
    const [leads, setLeads] = useState<Lead[]>([]);
    const [total, setTotal] = useState(0);
    const [pages, setPages] = useState(1);
    const [page, setPage] = useState(1);
    const [filter, setFilter] = useState("");
    const [searchInput, setSearchInput] = useState("");
    const [search, setSearch] = useState("");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [selected, setSelected] = useState<Map<string, Lead>>(new Map());

    const [importing, setImporting] = useState(false);
    const [importReport, setImportReport] = useState<ImportReport | null>(null);
    const [importError, setImportError] = useState("");
    const fileRef = useRef<HTMLInputElement>(null);

    const [confirmOpen, setConfirmOpen] = useState(false);
    const [sending, setSending] = useState(false);
    const [notice, setNotice] = useState("");

    const [drawerLead, setDrawerLead] = useState<Lead | null>(null);

    // ------------------------------------------------------------ loading
    const loadStats = useCallback(async () => {
        try {
            const res = await api.get("/admin/sales/stats");
            setStats(res.data);
        } catch (e) {
            console.error("Failed to load sales stats", e);
        }
    }, []);

    const loadLeads = useCallback(async () => {
        try {
            const res = await api.get("/admin/sales/leads", { params: { status: filter || undefined, search: search || undefined, page, limit: PAGE_SIZE } });
            setLeads(res.data.leads || []);
            setTotal(res.data.total || 0);
            setPages(res.data.pages || 1);
            setError("");
        } catch (e: any) {
            setError(errMsg(e, "Could not load leads"));
        } finally {
            setLoading(false);
        }
    }, [filter, search, page]);

    const refresh = useCallback(() => Promise.all([loadStats(), loadLeads()]), [loadStats, loadLeads]);

    useEffect(() => { loadLeads(); }, [loadLeads]);
    useEffect(() => { loadStats(); }, [loadStats]);

    // Search: wait until typing stops.
    useEffect(() => {
        const t = setTimeout(() => { setPage(1); setSearch(searchInput.trim()); }, 350);
        return () => clearTimeout(t);
    }, [searchInput]);

    // While invites are going out (3-8 s apart), refresh every 10 s.
    useEffect(() => {
        if (!stats?.queued) return;
        const t = setInterval(refresh, 10000);
        return () => clearInterval(t);
    }, [stats?.queued, refresh]);

    // ------------------------------------------------------------ selection
    const pageSelectable = leads.filter(canInvite);
    const allOnPage = pageSelectable.length > 0 && pageSelectable.every((l) => selected.has(l._id));

    const toggle = (l: Lead) => {
        setSelected((prev) => {
            const next = new Map(prev);
            if (next.has(l._id)) next.delete(l._id);
            else next.set(l._id, l);
            return next;
        });
    };
    const toggleAllOnPage = () => {
        setSelected((prev) => {
            const next = new Map(prev);
            if (allOnPage) pageSelectable.forEach((l) => next.delete(l._id));
            else pageSelectable.forEach((l) => next.set(l._id, l));
            return next;
        });
    };

    const selectedList = useMemo(() => Array.from(selected.values()), [selected]);
    const toSend = selectedList.filter(canInvite).length;
    const remaining = stats?.remainingToday ?? 0;
    const overQuota = toSend > remaining;

    // ------------------------------------------------------------ actions
    const onImport = async (file: File) => {
        setImporting(true);
        setImportError("");
        setImportReport(null);
        try {
            const form = new FormData();
            form.append("file", file);
            const res = await api.post("/admin/sales/leads/import", form, { headers: { "Content-Type": "multipart/form-data" } });
            setImportReport(res.data);
            setPage(1);
            await refresh();
        } catch (e: any) {
            setImportError(errMsg(e, "Import failed. Check that the file is a CSV with the sample's columns."));
        } finally {
            setImporting(false);
            if (fileRef.current) fileRef.current.value = "";
        }
    };

    const downloadSample = () => {
        const blob = new Blob([SAMPLE_CSV], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "pillora-sales-leads-sample.csv";
        a.click();
        URL.revokeObjectURL(url);
    };

    const sendInvites = async () => {
        setSending(true);
        try {
            const ids = selectedList.filter(canInvite).map((l) => l._id);
            const res = await api.post("/admin/sales/leads/send-invite", { leadIds: ids });
            const { queued, skipped } = res.data;
            const skippedCount = (skipped?.optedOut || 0) + (skipped?.alreadySent || 0) + (skipped?.alreadyQueued || 0) + (skipped?.notFound || 0);
            setNotice(`${queued} invite${queued === 1 ? "" : "s"} queued. They go out one by one, a few seconds apart.${skippedCount ? ` ${skippedCount} skipped.` : ""}`);
            setSelected(new Map());
            setConfirmOpen(false);
            await refresh();
        } catch (e: any) {
            setNotice("");
            alert(errMsg(e, "Could not send invites"));
            await loadStats();
        } finally {
            setSending(false);
        }
    };

    const onLeadChanged = (lead: Lead) => {
        setLeads((prev) => prev.map((l) => (l._id === lead._id ? { ...l, ...lead } : l)));
        setDrawerLead((d) => (d && d._id === lead._id ? { ...d, ...lead } : d));
        loadStats();
    };

    // ------------------------------------------------------------ render
    const s = stats;
    return (
        <div className="space-y-4 sm:space-y-5">
            {s?.dryRun && (
                <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                    <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" />
                    <p><span className="font-semibold">Test mode (WHATSAPP_DRY_RUN).</span> Messages are logged on the server, not sent to WhatsApp.</p>
                </div>
            )}

            {/* Stats */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
                <Stat label="Total leads" value={(s?.total ?? 0).toLocaleString("en-IN")} />
                <Stat label="Invite sent" value={s?.byStatus.sent ?? 0} tone="text-blue-700" sub="no reply yet" />
                <Stat label="Interested" value={s?.byStatus.interested ?? 0} tone="text-emerald-700" />
                <Stat label="Warm" value={s?.byStatus.warm ?? 0} tone="text-amber-700" />
                <Stat label="Demo booked" value={s?.byStatus.booked ?? 0} tone="text-violet-700" />
                <Stat label="Opted out" value={s?.byStatus.opted_out ?? 0} tone="text-rose-700" />
                <Stat
                    label="Sent today"
                    value={<>{s?.sentToday ?? 0}<span className="text-base font-semibold text-slate-400"> / {s?.dailyCap ?? 0}</span></>}
                    sub={s ? `${s.remainingToday} left today${s.queued ? ` · ${s.queued} sending` : ""}` : undefined}
                />
            </div>

            {/* Import + filters */}
            <section className="ui-card p-4 sm:p-5">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                    <div>
                        <h2 className="ui-title flex items-center gap-2"><Megaphone className="h-5 w-5 text-blue-600" /> WhatsApp demo invites</h2>
                        <p className="ui-subtitle">
                            Import doctors from a CSV, then send them the demo invite. Replies to the buttons are answered automatically; typed messages land here for you.
                        </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={downloadSample} className="ui-btn-secondary">
                            <Download className="h-4 w-4" /> Sample CSV
                        </button>
                        <input
                            ref={fileRef}
                            type="file"
                            accept=".csv,text/csv"
                            className="hidden"
                            onChange={(e) => { const f = e.target.files?.[0]; if (f) onImport(f); }}
                        />
                        <button type="button" onClick={() => fileRef.current?.click()} disabled={importing} className="ui-btn-dark">
                            {importing ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                            Import CSV
                        </button>
                    </div>
                </div>

                {importError && (
                    <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {importError}
                    </div>
                )}
                {importReport && (
                    <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                        <div className="flex items-start justify-between gap-3">
                            <p className="text-sm font-semibold text-slate-900">Import finished</p>
                            <button type="button" onClick={() => setImportReport(null)} className="text-slate-400 hover:text-slate-700" aria-label="Close import summary">
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-2 text-sm">
                            <span className="ui-badge border-slate-200 bg-white text-slate-700">{importReport.totalRows} rows</span>
                            <span className="ui-badge border-emerald-200 bg-emerald-50 text-emerald-700">{importReport.imported} imported</span>
                            <span className="ui-badge border-amber-200 bg-amber-50 text-amber-700">{importReport.duplicates} duplicates skipped</span>
                            <span className="ui-badge border-rose-200 bg-rose-50 text-rose-700">{importReport.invalid} invalid</span>
                        </div>
                        {importReport.problems.length > 0 && (
                            <ul className="mt-3 max-h-40 space-y-1 overflow-y-auto text-xs text-slate-600">
                                {importReport.problems.map((p, i) => (
                                    <li key={i}><span className="font-medium text-slate-800">Row {p.row}:</span> {p.reason}</li>
                                ))}
                            </ul>
                        )}
                    </div>
                )}

                <div className="mt-5 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                    <div role="group" aria-label="Filter leads by status" className="ui-segmented no-scrollbar flex w-fit max-w-full gap-1 overflow-x-auto">
                        {FILTERS.map((f) => (
                            <button
                                key={f.id || "all"}
                                type="button"
                                onClick={() => { setFilter(f.id); setPage(1); }}
                                aria-pressed={filter === f.id}
                                className={`ui-segment inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap ${filter === f.id ? "ui-segment-active" : ""}`}
                            >
                                {f.label}
                                {f.id === "unread" && !!s?.unreadReplies && (
                                    <span className="min-w-[18px] rounded-full bg-amber-400 px-1.5 text-center text-[11px] font-bold leading-4 text-slate-950">{s.unreadReplies}</span>
                                )}
                            </button>
                        ))}
                    </div>
                    <div className="relative w-full xl:w-72">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        <input
                            type="search"
                            value={searchInput}
                            onChange={(e) => setSearchInput(e.target.value)}
                            placeholder="Search name, clinic, city, phone"
                            className="ui-input pl-9"
                            aria-label="Search leads"
                        />
                    </div>
                </div>
            </section>

            {/* Selection bar */}
            {(selected.size > 0 || notice) && (
                <div className="flex flex-col gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-sm text-blue-900">
                        {selected.size > 0 ? (
                            <><span className="font-semibold">{selected.size} selected.</span> {remaining} of today&apos;s {s?.dailyCap ?? 0} invites left.</>
                        ) : notice}
                    </p>
                    <div className="flex gap-2">
                        {selected.size > 0 ? (
                            <>
                                <button type="button" onClick={() => setSelected(new Map())} className="ui-btn-secondary ui-btn-sm">Clear</button>
                                <button type="button" onClick={() => setConfirmOpen(true)} disabled={toSend === 0} className="ui-btn-primary ui-btn-sm">
                                    <Send className="h-3.5 w-3.5" /> Send demo invite
                                </button>
                            </>
                        ) : (
                            <button type="button" onClick={() => setNotice("")} className="ui-btn-secondary ui-btn-sm">Dismiss</button>
                        )}
                    </div>
                </div>
            )}

            {/* Table */}
            <section className="ui-card overflow-hidden">
                {loading ? (
                    <div className="flex flex-col items-center justify-center py-16">
                        <LoaderCircle className="mb-3 h-7 w-7 animate-spin text-blue-600" />
                        <p className="text-sm text-slate-500">Loading leads…</p>
                    </div>
                ) : error ? (
                    <div className="px-6 py-12 text-center">
                        <p className="font-semibold text-rose-600">{error}</p>
                        <button type="button" onClick={() => { setLoading(true); refresh(); }} className="ui-btn-primary mt-4">Try again</button>
                    </div>
                ) : leads.length === 0 ? (
                    <div className="m-4 ui-empty">
                        <Users className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                        <p className="font-medium text-slate-700">{search || filter ? "No leads match this filter" : "No leads yet"}</p>
                        <p className="mt-1">{search || filter ? "Try another status or search." : "Import a CSV to get started. Download the sample to see the columns."}</p>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="min-w-full divide-y divide-slate-100">
                            <thead className="bg-slate-50/70">
                                <tr>
                                    <th className="ui-th w-10">
                                        <input
                                            type="checkbox"
                                            checked={allOnPage}
                                            disabled={pageSelectable.length === 0}
                                            onChange={toggleAllOnPage}
                                            aria-label="Select all leads on this page that can be invited"
                                            className="h-4 w-4 rounded border-slate-300 text-blue-600"
                                        />
                                    </th>
                                    <th className="ui-th">Doctor</th>
                                    <th className="ui-th">Clinic</th>
                                    <th className="ui-th">City</th>
                                    <th className="ui-th">Phone</th>
                                    <th className="ui-th">Status</th>
                                    <th className="ui-th">Last sent</th>
                                    <th className="ui-th">Last reply</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {leads.map((l) => {
                                    const selectable = canInvite(l);
                                    return (
                                        <tr key={l._id} onClick={() => setDrawerLead(l)} className="cursor-pointer transition-colors hover:bg-slate-50/70">
                                            <td className="ui-td" onClick={(e) => e.stopPropagation()}>
                                                <input
                                                    type="checkbox"
                                                    checked={selected.has(l._id)}
                                                    disabled={!selectable}
                                                    onChange={() => toggle(l)}
                                                    aria-label={`Select ${l.name}`}
                                                    title={selectable ? undefined : l.queuedKind ? "Sending now" : l.status === "opted_out" ? "Opted out" : "Invite already sent"}
                                                    className="h-4 w-4 rounded border-slate-300 text-blue-600 disabled:opacity-30"
                                                />
                                            </td>
                                            <td className="ui-td">
                                                <div className="flex items-center gap-2">
                                                    {l.unreadReply && <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400" title="Unread reply" />}
                                                    <span className="font-semibold text-slate-900">{l.name}</span>
                                                    {l.lastError && <span title={l.lastError}><TriangleAlert className="h-3.5 w-3.5 text-rose-500" /></span>}
                                                </div>
                                            </td>
                                            <td className="ui-td">{l.clinicName || "—"}</td>
                                            <td className="ui-td">{l.city || "—"}</td>
                                            <td className="ui-td whitespace-nowrap font-mono text-[13px]">+{l.phone}</td>
                                            <td className="ui-td">
                                                <div className="flex flex-wrap items-center gap-1">
                                                    <StatusBadge status={l.status} />
                                                    {l.queuedKind && (
                                                        <span className="ui-badge border-sky-200 bg-sky-50 text-sky-700"><Clock className="h-3 w-3" /> Sending</span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="ui-td whitespace-nowrap">
                                                {fmtDate(l.lastSentAt)}
                                                {l.followupSentAt && <p className="text-xs text-slate-400">Follow-up {fmtDate(l.followupSentAt)}</p>}
                                            </td>
                                            <td className="ui-td max-w-[220px]">
                                                {l.lastReplyText ? (
                                                    <>
                                                        <p className="truncate" title={l.lastReplyText}>{l.lastReplyText}</p>
                                                        <p className="text-xs text-slate-400">{fmtDate(l.lastReplyAt)}</p>
                                                    </>
                                                ) : "—"}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}

                {!loading && !error && total > 0 && (
                    <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3 text-sm text-slate-500">
                        <p>{total.toLocaleString("en-IN")} lead{total === 1 ? "" : "s"} · page {page} of {pages}</p>
                        <div className="flex gap-2">
                            <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="ui-btn-secondary ui-btn-sm" aria-label="Previous page">
                                <ChevronLeft className="h-4 w-4" />
                            </button>
                            <button type="button" onClick={() => setPage((p) => Math.min(pages, p + 1))} disabled={page >= pages} className="ui-btn-secondary ui-btn-sm" aria-label="Next page">
                                <ChevronRight className="h-4 w-4" />
                            </button>
                        </div>
                    </div>
                )}
            </section>

            {confirmOpen && (
                <div className="ui-overlay" role="dialog" aria-modal="true" aria-labelledby="sales-confirm-title" onClick={() => !sending && setConfirmOpen(false)}>
                    <div className="ui-dialog max-w-md" onClick={(e) => e.stopPropagation()}>
                        <div className="p-5 sm:p-6">
                            <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-blue-50 text-blue-600"><Send className="h-5 w-5" /></span>
                            <h3 id="sales-confirm-title" className="ui-title">Send the demo invite?</h3>
                            <p className="ui-subtitle">
                                {toSend} doctor{toSend === 1 ? "" : "s"} will get the WhatsApp template <span className="font-mono text-[13px]">pillora_demo_invite_v1</span>, one by one, a few seconds apart.
                            </p>
                            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-sm text-slate-700">
                                <p>Today&apos;s quota: <span className="font-semibold">{remaining}</span> of {s?.dailyCap ?? 0} left</p>
                                {selected.size !== toSend && <p className="mt-1 text-slate-500">{selected.size - toSend} selected lead(s) can&apos;t be invited and will be skipped.</p>}
                            </div>
                            {overQuota && (
                                <p className="mt-3 flex items-start gap-2 text-sm text-rose-600">
                                    <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                                    That is more than today&apos;s remaining quota. Select {remaining || "no"} lead{remaining === 1 ? "" : "s"} or fewer, or send the rest tomorrow.
                                </p>
                            )}
                            {s?.dryRun && <p className="mt-3 text-xs text-amber-700">Test mode: nothing will reach WhatsApp.</p>}
                        </div>
                        <div className="flex justify-end gap-2 border-t border-slate-100 bg-slate-50/60 px-5 py-4">
                            <button type="button" onClick={() => setConfirmOpen(false)} disabled={sending} className="ui-btn-secondary">Cancel</button>
                            <button type="button" onClick={sendInvites} disabled={sending || overQuota || toSend === 0} className="ui-btn-primary">
                                {sending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                                Send {toSend}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {drawerLead && <LeadDrawer lead={drawerLead} onClose={() => setDrawerLead(null)} onChanged={onLeadChanged} />}
        </div>
    );
}

// ---------------------------------------------------------------- drawer

function LeadDrawer({ lead, onClose, onChanged }: { lead: Lead; onClose: () => void; onChanged: (l: Lead) => void }) {
    const [messages, setMessages] = useState<Message[]>([]);
    const [loading, setLoading] = useState(true);
    const [notes, setNotes] = useState(lead.notes || "");
    const [saving, setSaving] = useState<string | null>(null);
    const [error, setError] = useState("");
    const endRef = useRef<HTMLLIElement>(null);

    useEffect(() => {
        let alive = true;
        setLoading(true);
        setNotes(lead.notes || "");
        api.get(`/admin/sales/leads/${lead._id}/messages`)
            .then((res) => {
                if (!alive) return;
                setMessages(res.data.messages || []);
                if (lead.unreadReply) onChanged({ ...res.data.lead });
            })
            .catch((e) => alive && setError(errMsg(e, "Could not load the conversation")))
            .finally(() => alive && setLoading(false));
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [lead._id]);

    useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);

    const patch = async (what: string, body: any, confirmText?: string) => {
        if (confirmText && !confirm(confirmText)) return;
        setSaving(what);
        setError("");
        try {
            const res = await api.patch(`/admin/sales/leads/${lead._id}`, body);
            onChanged(res.data);
        } catch (e: any) {
            setError(errMsg(e, "Could not save"));
        } finally {
            setSaving(null);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40 backdrop-blur-[2px]" onClick={onClose}>
            <aside
                role="dialog"
                aria-modal="true"
                aria-labelledby="lead-drawer-title"
                onClick={(e) => e.stopPropagation()}
                className="flex h-full w-full max-w-lg flex-col bg-white shadow-2xl"
            >
                <header className="flex items-start justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <h3 id="lead-drawer-title" className="ui-title truncate">{lead.name}</h3>
                            <StatusBadge status={lead.status} />
                        </div>
                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-slate-500">
                            {lead.clinicName && <span className="flex items-center gap-1"><Building2 className="h-3.5 w-3.5" />{lead.clinicName}</span>}
                            {lead.city && <span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{lead.city}</span>}
                            <a href={`https://wa.me/${lead.phone}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-blue-600 hover:underline">
                                <Phone className="h-3.5 w-3.5" />+{lead.phone}
                            </a>
                        </div>
                    </div>
                    <button type="button" onClick={onClose} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50" aria-label="Close">
                        <X className="h-4 w-4" />
                    </button>
                </header>

                <div className="flex-1 space-y-5 overflow-y-auto p-4 sm:p-5">
                    {lead.lastError && (
                        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700">
                            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                            <span className="break-words">Last send failed: {lead.lastError}</span>
                        </div>
                    )}

                    <section>
                        <h4 className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-500"><MessageCircle className="h-3.5 w-3.5" /> Conversation</h4>
                        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                            {loading ? (
                                <div className="flex justify-center py-8"><LoaderCircle className="h-5 w-5 animate-spin text-blue-600" /></div>
                            ) : messages.length === 0 ? (
                                <p className="flex flex-col items-center py-8 text-sm text-slate-500"><Inbox className="mb-2 h-6 w-6 text-slate-300" />No messages yet</p>
                            ) : (
                                <ul className="space-y-2.5">
                                    {messages.map((m) => (
                                        <li key={m._id} className={`flex ${m.direction === "out" ? "justify-end" : "justify-start"}`}>
                                            <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm ${m.direction === "out" ? "rounded-br-md bg-blue-600 text-white" : "rounded-bl-md border border-slate-200 bg-white text-slate-800"}`}>
                                                {m.template && <p className={`mb-0.5 text-[11px] font-semibold ${m.direction === "out" ? "text-blue-100" : "text-slate-400"}`}>Template · {m.template}</p>}
                                                {m.type === "button" || m.type === "interactive" ? (
                                                    <p className="font-medium">Tapped: {m.body}</p>
                                                ) : (
                                                    <p className="whitespace-pre-wrap break-words">{m.body}</p>
                                                )}
                                                <p className={`mt-1 text-[11px] ${m.direction === "out" ? "text-blue-100" : "text-slate-400"}`}>
                                                    {fmtDate(m.createdAt)}{m.direction === "out" && m.status ? ` · ${m.status.replace("_", " ")}` : ""}
                                                </p>
                                                {m.error && <p className="mt-1 break-words text-[11px] text-rose-200">{m.error}</p>}
                                            </div>
                                        </li>
                                    ))}
                                    <li ref={endRef} aria-hidden="true" />
                                </ul>
                            )}
                        </div>
                        <p className="ui-hint">To answer a typed question, reply from the WhatsApp Business app or tap the phone number above.</p>
                    </section>

                    <section>
                        <label htmlFor="lead-notes" className="ui-label">Notes</label>
                        <textarea
                            id="lead-notes"
                            value={notes}
                            onChange={(e) => setNotes(e.target.value)}
                            rows={4}
                            maxLength={4000}
                            placeholder="Internal notes: call outcome, follow-up date…"
                            className="ui-input min-h-[96px] resize-y"
                        />
                        <button
                            type="button"
                            onClick={() => patch("notes", { notes })}
                            disabled={saving !== null || notes === (lead.notes || "")}
                            className="ui-btn-secondary ui-btn-sm mt-2"
                        >
                            {saving === "notes" ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                            Save notes
                        </button>
                    </section>

                    <dl className="grid grid-cols-2 gap-3 text-sm">
                        <div><dt className="text-xs text-slate-500">Invite sent</dt><dd className="text-slate-800">{fmtDate(lead.lastSentAt)}</dd></div>
                        <div><dt className="text-xs text-slate-500">Follow-up sent</dt><dd className="text-slate-800">{fmtDate(lead.followupSentAt)}</dd></div>
                        <div><dt className="text-xs text-slate-500">Last reply</dt><dd className="text-slate-800">{fmtDate(lead.lastReplyAt)}</dd></div>
                        <div><dt className="text-xs text-slate-500">Source</dt><dd className="text-slate-800">{lead.source || "—"}</dd></div>
                    </dl>

                    {error && <p className="text-sm text-rose-600">{error}</p>}
                </div>

                <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-100 bg-slate-50/60 p-4">
                    <button
                        type="button"
                        onClick={() => patch("opted_out", { status: "opted_out" }, `Mark ${lead.name} as opted out? Pillora will never message this number again.`)}
                        disabled={saving !== null || lead.status === "opted_out"}
                        className="ui-btn-secondary"
                    >
                        {saving === "opted_out" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4 text-rose-500" />}
                        Mark opted out
                    </button>
                    <button
                        type="button"
                        onClick={() => patch("booked", { status: "booked" })}
                        disabled={saving !== null || lead.status === "booked" || lead.status === "opted_out"}
                        className="ui-btn-success"
                    >
                        {saving === "booked" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CalendarCheck className="h-4 w-4" />}
                        Mark demo booked
                    </button>
                    {loading ? null : (
                        <button type="button" onClick={() => { setLoading(true); api.get(`/admin/sales/leads/${lead._id}/messages`).then((r) => setMessages(r.data.messages || [])).finally(() => setLoading(false)); }} className="ui-btn-soft" aria-label="Reload conversation">
                            <RefreshCw className="h-4 w-4" />
                        </button>
                    )}
                </footer>
            </aside>
        </div>
    );
}
