"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Table2 } from "lucide-react";
import PageAccess from "../../PageAccess";
import DepartmentView from "../../DepartmentView";
import Tables from "../../Tables";
import { useAuth } from "../../auth";

const ACCENT = "linear-gradient(135deg,#FFAA62 0%,#E53E30 100%)";

/* The Print Hub's own tables. They are kept apart from the ones on the Lockers
   page: same table, same sharing, a different set. */
function PrintTablesInner() {
  const { department } = useAuth();
  const [deptView, setDeptView] = useState("");
  useEffect(() => {
    if (!deptView && department?.id) setDeptView(department.id);
  }, [department, deptView]);

  return (
    <main className="flex-1 min-w-0 min-h-0 flex flex-col">
      <header className="px-4 sm:px-7 pt-5 sm:pt-6 pb-4 shrink-0 flex items-start gap-3 flex-wrap">
        <span className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0"
          style={{ background: ACCENT, color: "var(--on-accent)" }}>
          <Table2 size={18} />
        </span>
        <div className="mr-auto min-w-0">
          <Link href="/print" className="text-xs inline-flex items-center gap-1" style={{ color: "var(--muted)" }}>
            <ArrowLeft size={12} /> Print Hub
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight" style={{ color: "var(--text)" }}>Print Hub tables</h1>
          <p className="text-sm" style={{ color: "var(--muted)" }}>
            Flexible tables of text, images and videos, kept with the Print Hub and separate from the ones in Lockers.
          </p>
        </div>
        <DepartmentView value={deptView} onChange={setDeptView} />
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-7 pb-8">
        <Tables deptView={deptView} area="print" />
      </div>
    </main>
  );
}

export default function PrintTablesPage() {
  return (
    <PageAccess page="print">
      <PrintTablesInner />
    </PageAccess>
  );
}
