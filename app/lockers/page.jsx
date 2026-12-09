"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Lock, Table2 } from "lucide-react";
import PageAccess from "../PageAccess";
import DepartmentView from "../DepartmentView";
import Lockers from "../Lockers";
import Tables from "../Tables";
import { useAuth } from "../auth";

const ACCENT = "linear-gradient(135deg,#FFAA62 0%,#E53E30 100%)";

const TABS = [
  {
    id: "lockers", label: "Lockers", Icon: Lock,
    note: "One ad per locker: its images, videos and copy on a board you arrange, with a read-only link to share it.",
  },
  {
    id: "tables", label: "Tables", Icon: Table2,
    note: "Flexible tables of text, images and videos, with a read-only link for a whole table or a single row.",
  },
];

function LockersInner() {
  const { department } = useAuth();
  const router = useRouter();
  const params = useSearchParams();

  /* The tab lives in the address, so a link can point straight at the tables
     and the back button steps between the two. */
  const tab = params.get("tab") === "tables" ? "tables" : "lockers";
  const open = TABS.find((t) => t.id === tab) || TABS[0];
  const show = (id) => router.replace(id === "lockers" ? "/lockers" : `/lockers?tab=${id}`, { scroll: false });

  /* Its own department picker now that this is a page of its own, rather than
     borrowing the one inside Plug & Play. Both tabs read the same one. */
  const [deptView, setDeptView] = useState("");
  useEffect(() => {
    if (!deptView && department?.id) setDeptView(department.id);
  }, [department, deptView]);

  return (
    <main className="flex-1 min-w-0 min-h-0 flex flex-col">
      <header className="px-4 sm:px-7 pt-5 sm:pt-6 pb-4 shrink-0 flex items-start gap-3 flex-wrap">
        <span className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0"
          style={{ background: ACCENT, color: "var(--on-accent)" }}>
          <open.Icon size={18} />
        </span>
        <div className="mr-auto min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: "var(--text)" }}>Lockers</h1>
          <p className="text-sm" style={{ color: "var(--muted)" }}>{open.note}</p>
        </div>
        <DepartmentView value={deptView} onChange={setDeptView} />
      </header>

      <div className="px-4 sm:px-7 pb-3 shrink-0 flex items-center gap-2 flex-wrap">
        {TABS.map(({ id, label, Icon }) => {
          const on = id === tab;
          return (
            <button key={id} onClick={() => show(id)} aria-current={on ? "page" : undefined}
              className="tp-ib rounded-full px-3.5 py-2 text-sm font-medium inline-flex items-center gap-1.5"
              style={on
                ? { background: ACCENT, color: "var(--on-accent)", border: "1px solid transparent" }
                : { background: "var(--card)", color: "var(--text-2)", border: "1px solid var(--border)" }}>
              <Icon size={14} /> {label}
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-7 pb-8">
        {tab === "tables" ? <Tables deptView={deptView} area="lockers" /> : <Lockers deptView={deptView} />}
      </div>
    </main>
  );
}

export default function LockersPage() {
  return (
    <PageAccess page="lockers">
      {/* useSearchParams needs a boundary of its own at build time. */}
      <Suspense fallback={null}>
        <LockersInner />
      </Suspense>
    </PageAccess>
  );
}
