"use client";

import { useState } from "react";
import ConfigCraft from "./config-craft";
import Studio from "@/components/studio/studio";

export default function GeneratorWorkspace() {
  const [mode, setMode] = useState<"visual" | "form">("visual");
  return <div className="studio-wrap">
    <div className="workspace-tabs" role="tablist" aria-label="Generator mode">
      <button type="button" role="tab" aria-selected={mode === "visual"} onClick={() => setMode("visual")}>Visual builder</button>
      <button type="button" role="tab" aria-selected={mode === "form"} onClick={() => setMode("form")}>Classic form</button>
    </div>
    {mode === "visual" ? <Studio/> : <div className="-mx-4 lg:-mx-8"><ConfigCraft/></div>}
  </div>;
}
