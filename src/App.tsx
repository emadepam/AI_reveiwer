import React, { useState, useEffect } from "react";
import { createPatch } from 'diff';
import { 
  Shield, 
  CheckCircle2, 
  XCircle, 
  AlertTriangle, 
  Terminal, 
  FileCode, 
  Layout, 
  Play, 
  Loader2, 
  Copy, 
  Check,
  Search,
  GitMerge,
  Cpu,
  Zap,
  BookOpen,
  Wind,
  Link as LinkIcon,
  Upload,
  Edit3,
  ChevronDown,
  Smile
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import Markdown from "react-markdown";
import { cn } from "@/src/lib/utils";
import { auditMergeRequest, generateFix } from "./services/geminiService";

// Example MR Data for the demo
const EXAMPLES = [
  {
    id: "gcp-storage",
    name: "Security vulnerabilities — expected FAIL",
    mode: "merge_request_review",
    title: "feat: add gcs bucket for user uploads",
    description: "This MR adds a new GCS bucket for storing user profile pictures. It also updates the IAM policy for the service account.",
    originalContent: `resource "google_storage_bucket" "user_uploads" {
  name     = "user-uploads-prod"
  location = "US"
}

resource "google_project_iam_member" "storage_admin" {
  project = "my-project"
  role    = "roles/storage.objectViewer"
  member  = "serviceAccount:my-sa@my-project.iam.gserviceaccount.com"
}`,
    updatedContent: `resource "google_storage_bucket" "user_uploads" {
  name     = "user-uploads-prod"
  location = "US"
  labels = {
    purpose = "user-uploads"
  }
}

resource "google_project_iam_member" "storage_admin" {
  project = "my-project"
  role    = "roles/storage.admin"
  member  = "serviceAccount:my-sa@my-project.iam.gserviceaccount.com"
}`,
    diff: `--- a/terraform/main.tf
+++ b/terraform/main.tf
@@ -10,6 +10,12 @@
 resource "google_storage_bucket" "user_uploads" {
   name     = "user-uploads-prod"
   location = "US"
+  # Missing required tags: env, owner, cost_center
+  labels = {
+    purpose = "user-uploads"
+  }
 }
 
 resource "google_project_iam_member" "storage_admin" {
   project = "my-project"
-  role    = "roles/storage.objectViewer"
+  role    = "roles/storage.admin" # Security risk: Overly permissive
   member  = "serviceAccount:my-sa@my-project.iam.gserviceaccount.com"
 }`,
    ciLogs: "Pipeline #1234: terraform plan - 0 errors, 2 warnings (missing labels)",
    conventions: "Required GCP Labels: env, owner, cost_center, data_classification. Naming: kebab-case for buckets."
  },
  {
    id: "airflow-dag",
    name: "Airflow DAG Validation — expected FAIL",
    mode: "airflow_dag_validation",
    title: "feat: add daily sales dag",
    description: "Adding a new DAG to process daily sales data from BigQuery.",
    originalContent: `from airflow import DAG
from airflow.providers.google.cloud.operators.bigquery import BigQueryOperator
from datetime import datetime

with DAG('daily_sales', schedule_interval='@daily', start_date=datetime(2023, 1, 1)) as dag:
    t1 = BigQueryOperator(
        task_id='process_sales',
        sql='SELECT * FROM sales',
    )`,
    updatedContent: `from airflow import DAG
from airflow.providers.google.cloud.operators.bigquery import BigQueryOperator
from datetime import datetime

with DAG('daily_sales', schedule_interval='@daily', start_date=datetime(2023, 1, 1)) as dag:
    t1 = BigQueryOperator(
        task_id='process_sales',
        sql='SELECT * FROM sales',
        project_id='my-prod-project'
    )`,
    diff: `--- a/dags/daily_sales.py
+++ b/dags/daily_sales.py
@@ -10,5 +10,10 @@
 with DAG('daily_sales', schedule_interval='@daily', start_date=datetime(2023, 1, 1)) as dag:
     t1 = BigQueryOperator(
         task_id='process_sales',
         sql='SELECT * FROM sales',
+        # Missing retries and timeout
+        # Hardcoded project ID
+        project_id='my-prod-project'
+    )`,
    ciLogs: "DAG check: 1 warning (missing retries)",
    conventions: "All DAGs must have retries=3 and execution_timeout."
  },
  {
    id: "dataform-lineage",
    name: "Dataform Lineage — expected FAIL",
    mode: "dataform_lineage_tagging",
    title: "feat: add daily_sales model",
    description: "Adding a new daily_sales model to aggregate raw sales data. SQL is correct and follows best practices.",
    originalContent: `// No existing file (New Model)`,
    updatedContent: `config {
  type: "table",
  schema: "definitions",
  name: "daily_sales"
}

SELECT 
  order_id,
  customer_id,
  SUM(amount) AS total_amount
FROM \${ref("raw_sales")}
WHERE _PARTITIONTIME = TIMESTAMP(CURRENT_DATE())
GROUP BY order_id, customer_id`,
    diff: `--- definitions/daily_sales.sqlx
+++ definitions/daily_sales.sqlx
@@ -0,0 +1,11 @@
+config {
+  type: "table",
+  schema: "definitions",
+  name: "daily_sales"
+}
+
+SELECT 
+  order_id,
+  customer_id,
+  SUM(amount) AS total_amount
+FROM \${ref("raw_sales")}
+WHERE _PARTITIONTIME = TIMESTAMP(CURRENT_DATE())
+GROUP BY order_id, customer_id`,
    ciLogs: "Dataform compilation: SUCCESS",
    conventions: "All new models MUST have an entry in /docs/lineage.md and full metadata in config block."
  }
];

const DEFAULT_RULES = `mode: merge_request_review

verdict_rule: "any finding with severity BLOCK -> verdict FAIL"

severity_definitions:
  BLOCK: "Must fix before merge. Hardcoded secrets, critical security, missing mandatory labels."
  WARN: "Should fix. Naming violations, missing tests, style issues."
  INFO: "Consider improving. Documentation, complexity."`;

export default function App() {
  const [mode, setMode] = useState("merge_request_review");
  const [rules, setRules] = useState(DEFAULT_RULES);
  const [activeTab, setActiveTab] = useState("examples");
  const [selectedExampleId, setSelectedExampleId] = useState(EXAMPLES[0].id);
  const [codeViewTab, setCodeViewTab] = useState<"original" | "updated" | "diff">("diff");
  const [loadedMessage, setLoadedMessage] = useState<string | null>(null);
  
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [diff, setDiff] = useState("");
  const [originalCode, setOriginalCode] = useState("");
  const [updatedCode, setUpdatedCode] = useState("");
  const [ciLogs, setCiLogs] = useState("");
  const [conventions, setConventions] = useState("");
  
  const [loading, setLoading] = useState(false);
  const [fixLoading, setFixLoading] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [fixResult, setFixResult] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Real-time diff generation
  useEffect(() => {
    if (originalCode || updatedCode) {
      const patch = createPatch('file', originalCode, updatedCode, 'Original', 'Updated');
      setDiff(patch);
    }
  }, [originalCode, updatedCode]);

  const DiffViewer = ({ diffText }: { diffText: string }) => {
    const lines = diffText.split('\n');
    return (
      <div className="font-mono text-[11px] leading-relaxed overflow-x-auto bg-[#050505] p-4 rounded-xl border border-[#003300] min-h-[300px]">
        {lines.map((line, i) => {
          let colorClass = "text-[#008F11]";
          let bgColor = "transparent";
          if (line.startsWith('+') && !line.startsWith('+++')) {
            colorClass = "text-[#00FF00]";
            bgColor = "bg-[#00FF00]/10";
          } else if (line.startsWith('-') && !line.startsWith('---')) {
            colorClass = "text-[#FF4444]";
            bgColor = "bg-[#FF4444]/10";
          } else if (line.startsWith('@@')) {
            colorClass = "text-[#00FFFF]";
            bgColor = "bg-[#00FFFF]/5";
          }
          return (
            <div key={i} className={cn("whitespace-pre px-2", bgColor, colorClass)}>
              {line}
            </div>
          );
        })}
      </div>
    );
  };

  const handleAudit = async () => {
    if (!title || (!diff && !updatedCode)) return;
    setLoading(true);
    setResult(null);
    setFixResult(null);
    try {
      const auditResult = await auditMergeRequest({
        title,
        description,
        diff,
        originalCode,
        updatedCode,
        ciLogs,
        conventions,
        mode,
        rules
      });
      setResult(auditResult || "No result returned.");
    } catch (error) {
      console.error(error);
      setResult("Error running audit. Please check your API key.");
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateFix = async () => {
    if (!result) return;
    setFixLoading(true);
    try {
      const fix = await generateFix({
        title,
        description,
        diff,
        originalCode,
        updatedCode,
        ciLogs,
        conventions,
        mode,
        rules
      }, result);
      
      // Extract code from fixResult if it's in a code block, otherwise use as is
      const codeMatch = fix?.match(/```(?:[\w]*)\n([\s\S]*?)```/);
      const extractedCode = codeMatch ? codeMatch[1] : fix;
      
      setFixResult(fix || "No fix generated.");
      setUpdatedCode(extractedCode || "");
      setCodeViewTab("updated");
    } catch (error) {
      console.error(error);
      setFixResult("Error generating fix.");
    } finally {
      setFixLoading(false);
    }
  };

  const loadExample = () => {
    const example = EXAMPLES.find(ex => ex.id === selectedExampleId);
    if (example) {
      setTitle(example.title);
      setDescription(example.description);
      setDiff(example.diff.trim());
      setOriginalCode(example.originalContent || "");
      setUpdatedCode(example.updatedContent || "");
      setCiLogs(example.ciLogs || "");
      setConventions(example.conventions || "");
      setMode(example.mode);
      setLoadedMessage(`Loaded: ${example.name}`);
      setResult(null);
      setFixResult(null);
      setCodeViewTab("diff");
      setTimeout(() => setLoadedMessage(null), 3000);
    }
  };

  const copyToClipboard = () => {
    if (result) {
      navigator.clipboard.writeText(result);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="flex h-screen bg-black text-[#00FF00] font-mono overflow-hidden selection:bg-[#00FF00] selection:text-black">
      
      {/* Left Sidebar: Rules */}
      <aside className="w-80 border-r border-[#003300] bg-black flex flex-col">
        <div className="p-6 border-b border-[#003300] flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-[#00FF00]" />
          <h2 className="font-bold text-[#00FF00] uppercase tracking-widest text-xs">Rules — MR Review</h2>
        </div>
        <div className="p-6 flex-1 flex flex-col">
          <p className="text-[10px] text-[#008F11] mb-4 uppercase font-bold tracking-wider">
            Edit the YAML below to customize review standards.
          </p>
          <textarea
            value={rules}
            onChange={(e) => setRules(e.target.value)}
            className="flex-1 w-full p-4 bg-black border border-[#003300] rounded-lg text-[10px] font-mono text-[#00FF00] focus:outline-none focus:ring-1 focus:ring-[#00FF00]/30 resize-none"
            spellCheck={false}
          />
          <div className="mt-4 p-3 bg-[#003300]/20 border border-[#00FF00]/20 rounded-lg flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-[#00FF00]" />
            <span className="text-[10px] font-bold text-[#00FF00] uppercase tracking-widest">Rules valid</span>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 flex flex-col overflow-hidden">
        
        {/* Header */}
        <header className="bg-black border-b border-[#003300] p-10 text-[#00FF00] shadow-[0_0_30px_rgba(0,255,0,0.05)]">
          <div className="max-w-4xl mx-auto flex items-center gap-4">
            <div className="w-12 h-12 bg-[#003300] border border-[#00FF00]/30 rounded-full flex items-center justify-center backdrop-blur-sm shadow-[0_0_15px_rgba(0,255,0,0.1)]">
              <Smile className="w-7 h-7 text-[#00FF00]" />
            </div>
            <div>
              <h1 className="text-3xl font-bold tracking-tighter uppercase">AI Pre-Reviewer <span className="text-[#008F11]">PoC</span></h1>
              <p className="text-[#008F11] mt-1 text-[10px] font-bold uppercase tracking-[0.2em]">
                Multi-agent review powered by AI — Autonomous Gatekeeper
              </p>
            </div>
          </div>
        </header>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-10 custom-scrollbar">
          <div className="max-w-4xl mx-auto space-y-10">
            
            {/* Mode Selection */}
            <section>
              <div className="flex items-center gap-8">
                <label className="flex items-center gap-3 cursor-pointer group">
                  <input
                    type="radio"
                    name="mode"
                    value="merge_request_review"
                    checked={mode === "merge_request_review"}
                    onChange={(e) => setMode(e.target.value)}
                    className="w-4 h-4 text-[#00FF00] focus:ring-[#00FF00] bg-black border-[#003300]"
                  />
                  <div className="flex items-center gap-2">
                    <span className="text-lg">📋</span>
                    <span className={cn("text-[10px] font-bold uppercase tracking-widest transition-colors", mode === "merge_request_review" ? "text-[#00FF00]" : "text-[#008F11] group-hover:text-[#00FF00]")}>
                      Merge Request Review
                    </span>
                  </div>
                </label>

                <label className="flex items-center gap-3 cursor-pointer group">
                  <input
                    type="radio"
                    name="mode"
                    value="airflow_dag_validation"
                    checked={mode === "airflow_dag_validation"}
                    onChange={(e) => setMode(e.target.value)}
                    className="w-4 h-4 text-[#00FF00] focus:ring-[#00FF00] bg-black border-[#003300]"
                  />
                  <div className="flex items-center gap-2">
                    <Wind className={cn("w-4 h-4", mode === "airflow_dag_validation" ? "text-[#00FF00]" : "text-[#008F11]")} />
                    <span className={cn("text-[10px] font-bold uppercase tracking-widest transition-colors", mode === "airflow_dag_validation" ? "text-[#00FF00]" : "text-[#008F11] group-hover:text-[#00FF00]")}>
                      Airflow DAG Validation
                    </span>
                  </div>
                </label>

                <label className="flex items-center gap-3 cursor-pointer group">
                  <input
                    type="radio"
                    name="mode"
                    value="dataform_lineage_tagging"
                    checked={mode === "dataform_lineage_tagging"}
                    onChange={(e) => setMode(e.target.value)}
                    className="w-4 h-4 text-[#00FF00] focus:ring-[#00FF00] bg-black border-[#003300]"
                  />
                  <div className="flex items-center gap-2">
                    <LinkIcon className={cn("w-4 h-4", mode === "dataform_lineage_tagging" ? "text-[#00FF00]" : "text-[#008F11]")} />
                    <span className={cn("text-[10px] font-bold uppercase tracking-widest transition-colors", mode === "dataform_lineage_tagging" ? "text-[#00FF00]" : "text-[#008F11] group-hover:text-[#00FF00]")}>
                      Dataform Lineage & Tagging
                    </span>
                  </div>
                </label>
              </div>
              <div className="h-px bg-[#003300] mt-8" />
            </section>

            {/* Input Tabs */}
            <section>
              <div className="flex items-center gap-6 mb-6">
                <button
                  onClick={() => setActiveTab("paste")}
                  className={cn(
                    "flex items-center gap-2 pb-2 text-[10px] font-bold uppercase tracking-widest border-b-2 transition-all",
                    activeTab === "paste" ? "border-[#00FF00] text-[#00FF00]" : "border-transparent text-[#008F11] hover:text-[#00FF00]"
                  )}
                >
                  <Edit3 className="w-4 h-4" />
                  Paste Code
                </button>
                <button
                  onClick={() => setActiveTab("examples")}
                  className={cn(
                    "flex items-center gap-2 pb-2 text-[10px] font-bold uppercase tracking-widest border-b-2 transition-all",
                    activeTab === "examples" ? "border-[#00FF00] text-[#00FF00]" : "border-transparent text-[#008F11] hover:text-[#00FF00]"
                  )}
                >
                  <Zap className="w-4 h-4" />
                  Examples
                </button>
              </div>

              <div className="space-y-6">
                {activeTab === "examples" && (
                  <div className="space-y-4">
                    <p className="text-[10px] text-[#008F11] font-bold uppercase tracking-wider">Select a pre-built synthetic example to see the reviewer in action:</p>
                    <div className="relative">
                      <select
                        value={selectedExampleId}
                        onChange={(e) => setSelectedExampleId(e.target.value)}
                        className="w-full appearance-none bg-black border border-[#003300] rounded-lg px-12 py-3 text-[10px] font-bold uppercase tracking-widest text-[#00FF00] focus:outline-none focus:ring-1 focus:ring-[#00FF00]/30"
                      >
                        {EXAMPLES.map(ex => (
                          <option key={ex.id} value={ex.id}>{ex.name}</option>
                        ))}
                      </select>
                      <div className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-[#00FF00] shadow-[0_0_10px_rgba(0,255,0,0.5)]" />
                      <ChevronDown className="absolute right-4 top-1/2 -translate-y-1/2 w-4 h-4 text-[#00FF00]" />
                    </div>
                    <button
                      onClick={loadExample}
                      className="w-full py-3 border border-[#003300] bg-black rounded-lg text-[10px] font-bold uppercase tracking-widest text-[#00FF00] hover:bg-[#003300]/30 transition-colors"
                    >
                      Load example
                    </button>
                    <AnimatePresence>
                      {loadedMessage && (
                        <motion.div
                          initial={{ opacity: 0, y: -10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0 }}
                          className="p-4 bg-[#003300]/20 border border-[#00FF00]/20 rounded-lg text-[10px] font-bold uppercase tracking-widest text-[#00FF00]"
                        >
                          {loadedMessage}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}

                {(activeTab === "paste" || title) && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="space-y-6"
                  >
                    <div className="grid grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <label className="text-[10px] font-bold uppercase tracking-widest text-[#008F11]">MR Title</label>
                        <input
                          type="text"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          className="w-full p-3 bg-black border border-[#003300] rounded-lg text-[10px] font-mono text-[#00FF00] focus:outline-none focus:ring-1 focus:ring-[#00FF00]/30"
                          placeholder="feat: add something..."
                        />
                      </div>
                      <div className="space-y-2">
                        <label className="text-[10px] font-bold uppercase tracking-widest text-[#008F11]">Description</label>
                        <input
                          type="text"
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          className="w-full p-3 bg-black border border-[#003300] rounded-lg text-[10px] font-mono text-[#00FF00] focus:outline-none focus:ring-1 focus:ring-[#00FF00]/30"
                          placeholder="What changed?"
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-[10px] font-bold uppercase tracking-widest text-[#008F11]">Code Comparison</label>
                        <div className="flex items-center gap-2 bg-[#003300]/30 p-1 rounded-lg border border-[#00FF00]/10">
                          <button
                            onClick={() => setCodeViewTab("original")}
                            className={cn(
                              "px-3 py-1 text-[10px] font-bold uppercase tracking-wider rounded-md transition-all",
                              codeViewTab === "original" ? "bg-[#00FF00] text-black shadow-sm" : "text-[#008F11] hover:text-[#00FF00]"
                            )}
                          >
                            Original
                          </button>
                          <button
                            onClick={() => setCodeViewTab("updated")}
                            className={cn(
                              "px-3 py-1 text-[10px] font-bold uppercase tracking-wider rounded-md transition-all flex items-center gap-1",
                              codeViewTab === "updated" ? "bg-[#00FF00] text-black shadow-sm" : "text-[#008F11] hover:text-[#00FF00]"
                            )}
                          >
                            {fixResult && <Zap className="w-3 h-3 text-black" />}
                            Updated
                          </button>
                          <button
                            onClick={() => setCodeViewTab("diff")}
                            className={cn(
                              "px-3 py-1 text-[10px] font-bold uppercase tracking-wider rounded-md transition-all",
                              codeViewTab === "diff" ? "bg-[#00FF00] text-black shadow-sm" : "text-[#008F11] hover:text-[#00FF00]"
                            )}
                          >
                            Diff
                          </button>
                        </div>
                      </div>
                      <div className="relative group">
                        {codeViewTab === "diff" ? (
                          <DiffViewer diffText={diff} />
                        ) : (
                          <textarea
                            value={codeViewTab === "original" ? originalCode : updatedCode}
                            onChange={(e) => {
                              if (codeViewTab === "updated") setUpdatedCode(e.target.value);
                              if (codeViewTab === "original") setOriginalCode(e.target.value);
                            }}
                            rows={12}
                            className={cn(
                              "w-full p-4 bg-[#050505] text-[#00FF00] border border-[#003300] rounded-xl text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-[#00FF00]/30 resize-none transition-all",
                              codeViewTab === "updated" && fixResult && "border-[#00FF00]/50 shadow-[0_0_15px_rgba(0,255,0,0.1)]"
                            )}
                          />
                        )}
                        <div className="absolute top-4 right-4 opacity-0 group-hover:opacity-100 transition-opacity">
                          <span className="text-[10px] font-mono text-[#008F11] bg-black/80 px-2 py-1 rounded border border-[#003300]">
                            {codeViewTab === "original" ? "BASE (EDITABLE)" : codeViewTab === "updated" ? "PROPOSED (EDITABLE)" : "AUTO-GENERATED DIFF"}
                          </span>
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={handleAudit}
                      disabled={loading || !title || (!diff && !updatedCode)}
                      className={cn(
                        "w-full py-4 rounded-xl flex items-center justify-center gap-3 font-bold uppercase tracking-[0.2em] text-sm transition-all shadow-[0_0_20px_rgba(0,255,0,0.1)]",
                        loading || !title || (!diff && !updatedCode)
                          ? "bg-[#003300] text-[#008F11] cursor-not-allowed border border-[#003300]"
                          : "bg-[#00FF00] text-black hover:shadow-[0_0_30px_rgba(0,255,0,0.3)] active:scale-[0.98]"
                      )}
                    >
                      {loading ? (
                        <>
                          <Loader2 className="w-5 h-5 animate-spin" />
                          Running AI Audit...
                        </>
                      ) : (
                        <>
                          <Shield className="w-5 h-5" />
                          Audit Merge Request
                        </>
                      )}
                    </button>
                  </motion.div>
                )}
              </div>
            </section>

            {/* Results Section */}
            <AnimatePresence>
              {result && (
                <motion.section
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="bg-black border border-[#003300] rounded-2xl shadow-[0_0_30px_rgba(0,255,0,0.05)] overflow-hidden"
                >
                  <div className="bg-[#003300]/20 px-8 py-4 border-b border-[#003300] flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <Terminal className="w-4 h-4 text-[#00FF00]" />
                      <span className="text-[10px] font-bold uppercase tracking-[0.2em] text-[#008F11]">Audit Report</span>
                    </div>
                    <button 
                      onClick={copyToClipboard}
                      className="p-2 hover:bg-[#003300]/50 rounded-lg transition-colors text-[#008F11] hover:text-[#00FF00]"
                    >
                      {copied ? <Check className="w-4 h-4 text-[#00FF00]" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                  <div className="p-10 prose prose-sm max-w-none prose-invert prose-green">
                    <div className="markdown-body">
                      <Markdown>{result}</Markdown>
                    </div>
                    
                    {/* Fix Code Section */}
                    <div className="mt-12 pt-8 border-t border-[#003300]">
                      <div className="flex items-center justify-between mb-6">
                        <div className="flex items-center gap-2">
                          <Zap className="w-5 h-5 text-[#00FF00]" />
                          <h3 className="text-lg font-bold text-[#00FF00] m-0 uppercase tracking-widest">Instant Remediation</h3>
                        </div>
                        <button
                          onClick={handleGenerateFix}
                          disabled={fixLoading}
                          className={cn(
                            "px-6 py-2 rounded-lg text-[10px] font-bold uppercase tracking-widest transition-all flex items-center gap-2",
                            fixLoading 
                              ? "bg-[#003300] text-[#008F11] cursor-not-allowed" 
                              : "bg-[#00FF00] text-black hover:shadow-[0_0_15px_rgba(0,255,0,0.3)]"
                          )}
                        >
                          {fixLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                          {fixLoading ? "Generating Fix..." : "One-Shot Fix"}
                        </button>
                      </div>

                      <AnimatePresence>
                        {fixResult && (
                          <motion.div
                            initial={{ opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            className="bg-[#003300]/10 border border-[#00FF00]/20 rounded-xl p-6 overflow-hidden"
                          >
                            <div className="flex items-center justify-between mb-4">
                              <div className="flex items-center gap-2 text-[#00FF00]">
                                <CheckCircle2 className="w-4 h-4" />
                                <span className="text-[10px] font-bold uppercase tracking-widest">AI Suggested Fix</span>
                              </div>
                              <button
                                onClick={() => {
                                  navigator.clipboard.writeText(fixResult);
                                }}
                                className="p-2 hover:bg-[#003300]/50 rounded-lg transition-colors text-[#00FF00]"
                                title="Copy Fix"
                              >
                                <Copy className="w-4 h-4" />
                              </button>
                            </div>
                            <div className="prose prose-sm max-w-none prose-invert prose-green">
                              <Markdown>{fixResult}</Markdown>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </div>
                </motion.section>
              )}
            </AnimatePresence>
          </div>
        </div>
      </main>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: #003300;
          border-radius: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: #00FF00;
        }
        
        /* Markdown Overrides */
        .markdown-body table {
          width: 100%;
          border-collapse: collapse;
          margin: 1.5rem 0;
          font-size: 0.75rem;
        }
        .markdown-body th {
          text-align: left;
          color: #00FF00;
          text-transform: uppercase;
          letter-spacing: 0.05em;
        }
        .markdown-body blockquote {
          border-left: 4px solid #00FF00;
          padding-left: 1rem;
          margin: 1rem 0;
          color: #008F11;
          font-style: italic;
        }
        .markdown-body code {
          background: #003300;
          padding: 0.2rem 0.4rem;
          border-radius: 4px;
          font-family: monospace;
          color: #00FF00;
        }
        .markdown-body pre {
          background: #050505;
          padding: 1rem;
          border-radius: 8px;
          overflow-x: auto;
          color: #00FF00;
          border: 1px solid #003300;
        }
      `}</style>
    </div>
  );
}
