import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || "" });

export interface MRAuditInput {
  title: string;
  description: string;
  diff: string;
  originalCode?: string;
  updatedCode?: string;
  ciLogs?: string;
  conventions?: string;
  mode: string;
  rules: string;
}

export async function auditMergeRequest(input: MRAuditInput) {
  const prompt = `
    You are an AI Pre-Reviewer / Gatekeeper agent.
    
    CURRENT MODE: ${input.mode}
    REVIEW RULES (YAML):
    ${input.rules}

    INPUTS:
    - MR Title: ${input.title}
    - MR Description: ${input.description}
    - Diff: ${input.diff}
    ${input.originalCode ? `- Original Code: ${input.originalCode}` : ""}
    ${input.updatedCode ? `- Updated Code: ${input.updatedCode}` : ""}
    - CI Logs: ${input.ciLogs || "N/A"}
    - Repository Conventions: ${input.conventions || "N/A"}

    TASK:
    Run an automated audit based on the provided mode and rules.
    If mode is 'airflow_dag_validation', focus on Airflow best practices, task dependencies, and scheduling.
    If mode is 'dataform_lineage_tagging', focus on Dataform SQLX patterns, lineage, and documentation.
    Otherwise, perform a standard Merge Request Review.
    
    If both Original Code and Updated Code are provided, use them to understand the full context of the changes beyond just the diff.

    OUTPUT FORMAT:
    Return your response in Markdown format following this structure:
    1) Executive Summary (GitLab Duo–style)
    2) Findings (table with Category, Severity, Finding, Evidence, Recommendation, Suggested Owner)
    3) Required Fixes to Merge (only if failing or conditional)
    4) Optional Improvements
    5) Instant Remediation (GCP + GitLab) with Gemini Code Assist and GitLab Duo prompts.

    BEHAVIOR RULES:
    - Cite evidence for every claim.
    - If you can’t verify something, label it “Unable to verify”.
    - Include a "Summary" section.
  `;

  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: prompt,
  });

  return response.text;
}

export async function generateFix(input: MRAuditInput, findings: string) {
  const prompt = `
    You are an AI Developer Assistant. 
    Based on the following MR Audit findings and the original code, generate the FIXED version of the files.
    
    ORIGINAL MR:
    - Title: ${input.title}
    - Description: ${input.description}
    - Diff: ${input.diff}
    
    AUDIT FINDINGS:
    ${findings}

    TASK:
    Provide a COMPLETE, ONE-SHOT solution that addresses ALL audit findings at once. 
    Do not require multiple iterations. The output must be the final, corrected version of the code that passes all checks.
    
    If multiple files are involved (e.g., a code file and a documentation file like /docs/lineage.md), provide them clearly.
    
    OUTPUT FORMAT:
    Return your response in Markdown. Use code blocks with filenames as headers or within the code block if possible.
    Also provide a brief "Fix Summary" explaining what was corrected.
  `;

  const response = await ai.models.generateContent({
    model: "gemini-3-flash-preview",
    contents: prompt,
  });

  return response.text;
}
