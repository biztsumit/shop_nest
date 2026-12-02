"use client";

import { apiTokenListSchema, createApiTokenSchema, createdApiTokenSchema, type ApiToken, type CreatedApiToken } from "@shop/shared";
import { Check, Copy, Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SelectField, TextField } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api, ApiRequestError, errorMessage } from "@/lib/client-api";
import { formatDate, formatDateTime } from "@/lib/format";
import { useLoad } from "@/lib/use-load";
import { AdminHeader } from "../admin-shell";

// Your own API tokens: for tools that read (or change) the shop for you, like the MCP server
// that lets Claude answer questions about the shop. Only you see yours.
export default function AdminApiTokensPage() {
  const { data, error, reload } = useLoad("/admin/api-tokens", apiTokenListSchema);
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedApiToken | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const revoke = async (t: ApiToken) => {
    if (!confirm(`Revoke "${t.name}"? Anything using it stops working at once.`)) return;
    setBusy(t.id);
    try {
      await api(`/admin/api-tokens/${t.id}`, { method: "DELETE" });
      toast.show(`"${t.name}" revoked`);
      if (created?.apiToken.id === t.id) setCreated(null);
      reload();
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <AdminHeader title="API tokens">
        {!creating && !created && <Button onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden /> New token</Button>}
      </AdminHeader>
      <p className="max-w-2xl text-sm text-muted">
        For tools that use the admin area for you, like the shop-nest MCP server (Claude). A token works only on the admin area,
        only while you&apos;re an admin, and stops working when it runs out, when you revoke it, change your password or log out everywhere.
      </p>

      {creating && (
        <NewToken onDone={(made) => { setCreating(false); if (made) { setCreated(made); reload(); } }} />
      )}
      {created && <ShowOnce created={created} onClose={() => setCreated(null)} />}

      {error && <p role="alert" className="text-danger">{error}</p>}
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left text-xs text-muted uppercase">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Token</th>
              <th scope="col" className="px-4 py-3 font-medium">Can</th>
              <th scope="col" className="px-4 py-3 font-medium">Last used</th>
              <th scope="col" className="px-4 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data === null && !error && <tr><td colSpan={4} className="px-4 py-8 text-center text-muted">Loading…</td></tr>}
            {data?.length === 0 && <tr><td colSpan={4} className="px-4 py-8 text-center text-muted">No API tokens yet.</td></tr>}
            {data?.map((t) => {
              const state = status(t);
              return (
                <tr key={t.id}>
                  <td className="px-4 py-3">
                    <span className="font-medium">{t.name}</span>
                    <span className="block font-mono text-xs text-muted">{t.hint} · made {formatDate(t.createdAt)}</span>
                  </td>
                  <td className="px-4 py-3">{t.scope === "WRITE" ? "Read and change" : "Read only"}</td>
                  <td className="px-4 py-3 text-muted">{t.lastUsedAt ? formatDateTime(t.lastUsedAt) : "Never"}</td>
                  <td className="px-4 py-3">
                    <span className="flex items-center gap-2">
                      <Badge tone={state.tone}>{state.label}</Badge>
                      {state.live && <Button size="sm" variant="ghost" loading={busy === t.id} onClick={() => revoke(t)}>Revoke</Button>}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const status = (t: ApiToken): { label: string; tone: "success" | "neutral" | "danger"; live: boolean } =>
  t.revokedAt
    ? { label: "revoked", tone: "danger", live: false }
    : new Date(t.expiresAt) <= new Date()
      ? { label: "expired", tone: "neutral", live: false }
      : { label: `until ${formatDate(t.expiresAt)}`, tone: "success", live: true };

function NewToken({ onDone }: { onDone: (made: CreatedApiToken | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const checked = createApiTokenSchema.safeParse({ name: f.name, scope: f.scope, expiresInDays: Number(f.expiresInDays) });
    if (!checked.success) {
      setFields(Object.fromEntries(checked.error.issues.map((i) => [String(i.path[0]), i.message])));
      return;
    }
    setBusy(true);
    setFields({});
    setError(null);
    try {
      onDone(createdApiTokenSchema.parse(await api("/admin/api-tokens", { method: "POST", body: checked.data })));
    } catch (err) {
      setError(errorMessage(err));
      if (err instanceof ApiRequestError) setFields(err.fields);
      setBusy(false);
    }
  };

  return (
    <Card className="p-5">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-3" noValidate>
        <TextField label="Name" name="name" placeholder="Claude on my laptop" error={fields.name} maxLength={60} hint="Where it's used, to know which one to revoke" />
        <SelectField label="It can" name="scope" defaultValue="READ" hint="Read only is enough for questions about the shop">
          <option value="READ">Read only</option>
          <option value="WRITE">Read and change</option>
        </SelectField>
        <SelectField label="Works for" name="expiresInDays" defaultValue="90">
          <option value="30">30 days</option>
          <option value="90">90 days</option>
          <option value="365">1 year</option>
        </SelectField>
        {error && <p role="alert" className="text-sm text-danger sm:col-span-3">{error}</p>}
        <div className="flex gap-2 sm:col-span-3">
          <Button type="submit" loading={busy}>Make token</Button>
          <Button variant="ghost" onClick={() => onDone(null)}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

// The token itself, this one time: the shop keeps only a fingerprint of it
function ShowOnce({ created, onClose }: { created: CreatedApiToken; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(created.token);
      setCopied(true);
    } catch {
      // No clipboard (an http page, a blocked permission): the token is selectable as text
    }
  };

  return (
    <Card className="flex flex-col gap-3 border-brand p-5">
      <h2 className="font-medium">Your new token &quot;{created.apiToken.name}&quot;</h2>
      <p className="text-sm text-muted">Copy it now: it won&apos;t be shown again. Treat it like a password.</p>
      <div className="flex flex-wrap items-center gap-2">
        <code className="rounded-lg bg-subtle px-3 py-2 font-mono text-sm break-all select-all">{created.token}</code>
        <Button size="sm" variant="secondary" onClick={copy}>
          {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />} {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="text-sm text-muted">
        For the MCP server, put it in <code className="font-mono">apps/mcp/.env</code> as <code className="font-mono">SHOP_API_TOKEN=…</code>
      </p>
      <div><Button variant="ghost" onClick={onClose}>Done</Button></div>
    </Card>
  );
}
