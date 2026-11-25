"use client";

import { adminCategoryListSchema, parseSizeGuideText, sizeGuideSchema, sizeGuideText, slugify, type AdminCategory } from "@shop/shared";
import { Plus, Ruler } from "lucide-react";
import { useState, type FormEvent } from "react";
import { SizeGuideTable } from "@/components/size-guide";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SelectField, TextareaField, TextField } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { api, ApiRequestError, errorMessage } from "@/lib/client-api";
import { useLoad } from "@/lib/use-load";
import { AdminHeader } from "../admin-shell";

const EXAMPLE = "Size | Chest (in) | Length (in)\nS | 36 | 27\nM | 38 | 28";

// Categories, and the size chart each one shows on its products' pages. A category without a
// chart of its own uses its parent's (one chart on "Clothing" covers the tops under it).
export default function AdminCategoriesPage() {
  const { data, error, reload } = useLoad("/admin/categories", adminCategoryListSchema);
  const toast = useToast();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const byId = new Map((data ?? []).map((c) => [c.id, c]));
  // Where a category's chart comes from: its own, a parent's, or nowhere
  const chartFrom = (c: AdminCategory): AdminCategory | null => {
    for (let at: AdminCategory | undefined = c, depth = 0; at && depth < 10; at = at.parentId ? byId.get(at.parentId) : undefined, depth++) {
      if (at.sizeGuide) return at;
    }
    return null;
  };

  return (
    <div className="flex flex-col gap-6">
      <AdminHeader title="Categories">
        {!creating && <Button onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden /> New category</Button>}
      </AdminHeader>
      {creating && data && <NewCategory categories={data} onDone={(created) => { setCreating(false); if (created) { toast.show("Category created"); reload(); } }} />}
      {error && <p role="alert" className="text-danger">{error}</p>}
      {data === null && !error && <div className="h-40 animate-pulse rounded-xl bg-subtle" />}
      {data?.length === 0 && <p className="text-muted">No categories yet.</p>}
      <ul className="flex flex-col gap-3">
        {data?.map((c) => {
          const from = chartFrom(c);
          return (
            <li key={c.id}>
              <Card className="flex flex-col gap-4 p-4" aria-label={`Category ${c.name}`} role="region">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-col">
                    <span className="font-medium">{c.name}</span>
                    <span className="text-sm text-muted">
                      {c.parentId && <>in {byId.get(c.parentId)?.name ?? "?"} · </>}
                      {c.productCount} {c.productCount === 1 ? "product" : "products"} ·{" "}
                      <Ruler className="inline size-3.5" aria-hidden />{" "}
                      {from === c ? `size guide: ${c.sizeGuide!.rows.length} sizes` : from ? `size guide from ${from.name}` : "no size guide"}
                    </span>
                  </div>
                  {editing !== c.id && <Button size="sm" variant="secondary" onClick={() => setEditing(c.id)}>Edit</Button>}
                </div>
                {editing === c.id && (
                  <CategoryEditor
                    category={c}
                    inherited={from !== c ? from : null}
                    onDone={(saved) => { setEditing(null); if (saved) { toast.show(`${c.name} saved. Product pages show it within a few minutes.`); reload(); } }}
                  />
                )}
              </Card>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CategoryEditor({ category, inherited, onDone }: { category: AdminCategory; inherited: AdminCategory | null; onDone: (saved: boolean) => void }) {
  const toast = useToast();
  const [chart, setChart] = useState(sizeGuideText(category.sizeGuide));
  const [note, setNote] = useState(category.sizeGuide?.note ?? "");
  const [busy, setBusy] = useState(false);
  // The chart as it will be saved, checked with the same rules as the API: null = none
  const parsed = parseSizeGuideText(chart, note);
  const checked = parsed ? sizeGuideSchema.safeParse(parsed) : null;
  const problem = checked && !checked.success ? `The chart ${checked.error.issues[0]!.message}.` : null;

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (problem) return;
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true);
    try {
      await api(`/admin/categories/${category.id}`, { method: "PATCH", body: { name: f.name, description: f.description, sizeGuide: checked?.success ? checked.data : null } });
      onDone(true);
    } catch (err) {
      toast.show(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="grid gap-4 border-t border-line pt-4 lg:grid-cols-2">
      <div className="flex flex-col gap-4">
        <TextField label="Name" name="name" required maxLength={100} defaultValue={category.name} />
        <TextareaField label="Description" name="description" rows={2} maxLength={2000} defaultValue={category.description} />
        <TextareaField
          label="Size chart"
          value={chart}
          onChange={(e) => setChart(e.target.value)}
          rows={7}
          placeholder={EXAMPLE}
          className="font-mono text-sm"
          hint={`One line per size, cells separated by |. The first line names the columns (units in the name). Empty = ${inherited ? `use ${inherited.name}'s chart` : "no chart"}.`}
          error={problem ?? undefined}
        />
        <TextField label="How to measure (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Measure a top that fits you well, laid flat." />
        <div className="flex gap-2">
          <Button type="submit" loading={busy} disabled={problem !== null}>Save</Button>
          <Button type="button" variant="ghost" onClick={() => onDone(false)}>Cancel</Button>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-sm font-medium">What shoppers see</span>
        {checked?.success ? <SizeGuideTable guide={checked.data} />
          : inherited?.sizeGuide ? <><p className="text-sm text-muted">{inherited.name}&apos;s chart:</p><SizeGuideTable guide={inherited.sizeGuide} /></>
          : <p className="text-sm text-muted">No size guide on these products.</p>}
      </div>
    </form>
  );
}

function NewCategory({ categories, onDone }: { categories: AdminCategory[]; onDone: (created: boolean) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const toast = useToast();

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    setBusy(true);
    setFields({});
    try {
      await api("/admin/categories", { method: "POST", body: { name: f.name, slug: f.slug, parentId: f.parentId || null } });
      onDone(true);
    } catch (err) {
      if (err instanceof ApiRequestError && Object.keys(err.fields).length > 0) setFields(err.fields);
      else toast.show(errorMessage(err), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="p-5">
      <form onSubmit={create} className="grid gap-4 sm:grid-cols-3">
        <TextField label="Name" name="name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} error={fields.name} />
        <TextField label="Slug (in the web address)" name="slug" required key={slugify(name)} defaultValue={slugify(name)} error={fields.slug} />
        <SelectField label="Inside" name="parentId" defaultValue="">
          <option value="">Nothing (top level)</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </SelectField>
        <div className="flex gap-2 sm:col-span-3">
          <Button type="submit" loading={busy}>Create category</Button>
          <Button type="button" variant="ghost" onClick={() => onDone(false)}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}
