/* UI coordinates inputs and safe rendering; the Python engine owns every score. */
"use strict";
const byId = (id) => document.getElementById(id);
const state = { report: null, busy: false, draft: null, jdApplied: false };
const controls = ["analyze-button", "load-demo", "import-file"];

function clearResult() {
  state.report = null;
  byId("report-output").hidden = true;
  byId("export-bar").hidden = true;
  byId("empty-state").hidden = false;
}

byId("analysis-form").addEventListener("input", () => {
  clearResult();
  byId("status").textContent = "Inputs changed. Run analysis to refresh the evidence.";
});

function setBusy(busy, message = "") {
  state.busy = busy;
  controls.forEach((id) => {
    byId(id).disabled = busy;
  });
  byId("analysis-form")
    .querySelectorAll("input, textarea, button")
    .forEach((control) => {
      control.disabled = busy;
    });
  byId("status").textContent = message;
  byId("error").hidden = true;
  byId("analysis-form").setAttribute("aria-busy", String(busy));
  byId("apply-jd").disabled = busy || !state.draft;
}

function clearDraft() {
  state.draft = null;
  state.jdApplied = false;
  byId("jd-draft").hidden = true;
  byId("apply-jd").disabled = true;
}

byId("jd-file").addEventListener("change", () => {
  clearDraft();
  const file = byId("jd-file").files[0];
  byId("jd-file-name").textContent = file ? file.name : "No JD selected";
  if (file) byId("jd-text").value = "";
});
byId("jd-text").addEventListener("input", () => {
  clearDraft();
  byId("jd-file").value = "";
  byId("jd-file-name").textContent = "No JD selected";
});

function requirementLines(requirements) {
  return requirements.map((r) => `${r.skill} | ${r.importance} | ${r.weight}`).join("\n");
}

function safeList(id, lines) {
  const list = byId(id);
  list.replaceChildren();
  lines.forEach((line) => {
    const item = document.createElement("li");
    item.textContent = line;
    list.appendChild(item);
  });
}

async function extractDraft(text = byId("jd-text").value, file = byId("jd-file").files[0]) {
  if (file && file.size > 2 * 1024 * 1024) throw new Error("Maximum JD file size is 2 MiB.");
  const data = new FormData();
  data.set("text", text);
  if (file) data.set("file", file);
  const { draft } = await (
    await request("/api/job/extract", { method: "POST", body: data })
  ).json();
  state.draft = draft;
  byId("jd-draft-summary").textContent =
    `${draft.title} · Minimum years: ${draft.minimum_years} · Experience points: ${draft.experience_weight}`;
  byId("jd-draft-skills").textContent =
    requirementLines(draft.requirements) || "Add requirements manually after applying.";
  safeList("jd-warnings", draft.warnings);
  safeList(
    "jd-evidence",
    draft.fields.map((f) => `${f.field}: ${f.value} — L${f.evidence.line}: ${f.evidence.text}`),
  );
  byId("jd-draft").hidden = false;
  return draft;
}

byId("extract-jd").addEventListener("click", async () => {
  if (state.busy) return;
  clearDraft();
  setBusy(true, "Extracting a JD draft for your review…");
  try {
    await extractDraft();
    setBusy(false, "JD draft ready. Review the fields and source evidence before applying.");
  } catch (error) {
    setBusy(false);
    showError(error);
  }
});

function applyDraft() {
  const draft = state.draft;
  byId("job-title").value = draft.title;
  byId("requirements").value = requirementLines(draft.requirements);
  byId("minimum-years").value = draft.minimum_years;
  byId("experience-weight").value = draft.experience_weight;
  state.jdApplied = true;
  clearResult();
}

byId("apply-jd").addEventListener("click", () => {
  if (state.busy || !state.draft) return;
  applyDraft();
  byId("status").textContent = "JD draft applied. Review/edit the role, then analyze the resume.";
});

async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error("Connection unavailable. Check your network and try again.");
  }
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(body?.error?.message || `Request failed (${response.status}). Try again.`);
  }
  return response;
}

function showError(error) {
  byId("error").textContent =
    error instanceof Error ? error.message : "The request could not finish.";
  byId("error").hidden = false;
}

function renderResult(result) {
  state.report = result.report;
  // HTML originates only from the server's autoescaped Jinja report template.
  byId("report-output").innerHTML = result.html;
  byId("empty-state").hidden = true;
  byId("report-output").hidden = false;
  byId("export-bar").hidden = false;
}

byId("load-demo").addEventListener("click", async () => {
  if (state.busy) return;
  clearDraft();
  byId("jd-text").value = "";
  byId("jd-file").value = "";
  byId("jd-file-name").textContent = "No JD selected";
  clearResult();
  setBusy(true, "Loading the authored synthetic example…");
  try {
    const demo = await (await request("/api/demo")).json();
    byId("job-title").value = demo.job.title;
    byId("requirements").value = demo.job.requirements
      .map((r) => `${r.skill} | ${r.importance} | ${r.weight}`)
      .join("\n");
    byId("minimum-years").value = demo.job.minimum_years;
    byId("experience-weight").value = demo.job.experience_weight;
    byId("as-of").value = demo.as_of;
    byId("resume-text").value = demo.text;
    byId("resume-file").value = "";
    byId("file-name").textContent = "Synthetic text example loaded";
    setBusy(false, "Sample ready. Edit the rubric or select Analyze role alignment.");
  } catch (error) {
    setBusy(false);
    showError(error);
  }
});

byId("resume-file").addEventListener("change", () => {
  const file = byId("resume-file").files[0];
  byId("file-name").textContent = file ? file.name : "No document selected";
  if (file) byId("resume-text").value = "";
});

byId("analysis-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.busy) return;
  clearResult();
  setBusy(true, "Extracting document evidence and calculating the disclosed rubric…");
  try {
    const rawRequirements = byId("requirements").value.trim();
    const pendingJd =
      !state.jdApplied && (byId("jd-text").value.trim() || byId("jd-file").files[0]);
    // A prose JD is not a malformed weighted rubric. Prepare a reviewable draft
    // instead of exposing pipe syntax or silently scoring guessed priorities.
    const proseInSkills = rawRequirements && !rawRequirements.includes("|");
    if (pendingJd || proseInSkills) {
      if (pendingJd) {
        if (!state.draft) await extractDraft();
      } else {
        byId("jd-text").value = rawRequirements;
        byId("jd-file").value = "";
        byId("jd-file-name").textContent = "No JD selected";
        await extractDraft(rawRequirements, null);
      }
      applyDraft();
      byId("jd-text").closest("details").open = true;
      setBusy(
        false,
        state.draft.requirements.length
          ? "JD fields prepared. Review the extracted skills, weights and warnings, then select Analyze role alignment again. Your resume is still attached."
          : "No supported skills found in the JD. Add skills and priorities below before analyzing; review the extraction warnings.",
      );
      byId("requirements").focus();
      return;
    }
    if (!rawRequirements)
      throw new Error("Upload or paste a job description above, or add at least one skill below.");
    const requirements = byId("requirements")
      .value.split("\n")
      .filter((line) => line.trim())
      .map((line, index) => {
        const parts = line.split("|").map((part) => part.trim());
        if (
          parts.length !== 3 ||
          !["required", "preferred"].includes(parts[1]) ||
          !/^([1-9]|10)$/.test(parts[2])
        ) {
          throw new Error(
            `Requirement line ${index + 1}: enter, for example, Python | required | 3 (weight 1–10). For a full job description, use Upload or paste a job description above.`,
          );
        }
        const alternatives = parts[0].split(/\s+OR\s+/i).map((term) => term.trim());
        return {
          skill: parts[0],
          importance: parts[1],
          weight: Number(parts[2]),
          ...(alternatives.length > 1 ? { alternatives } : {}),
        };
      });
    const file = byId("resume-file").files[0];
    if (file && file.size > 2 * 1024 * 1024) throw new Error("Maximum resume file size is 2 MiB.");
    const data = new FormData();
    data.set(
      "job_json",
      JSON.stringify({
        title: byId("job-title").value,
        requirements,
        minimum_years: Number(byId("minimum-years").value),
        experience_weight: Number(byId("experience-weight").value),
      }),
    );
    data.set("as_of", byId("as-of").value);
    data.set("text", byId("resume-text").value);
    if (file) data.set("file", file);
    renderResult(await (await request("/api/analyze", { method: "POST", body: data })).json());
    setBusy(false, "Analysis ready. Review the evidence and parsing checks below.");
  } catch (error) {
    setBusy(false);
    showError(error);
  }
});

byId("import-file").addEventListener("change", async () => {
  const file = byId("import-file").files[0];
  if (!file || state.busy) return;
  setBusy(true, "Validating the saved JSON report and checking its score…");
  try {
    const data = new FormData();
    data.set("file", file);
    renderResult(await (await request("/api/import", { method: "POST", body: data })).json());
    setBusy(false, "Saved report opened. It retains its original analysis date and rubric.");
  } catch (error) {
    setBusy(false);
    showError(error);
  }
  byId("import-file").value = "";
});

document.querySelectorAll("[data-export]").forEach((button) =>
  button.addEventListener("click", async () => {
    if (!state.report || state.busy) return;
    setBusy(true, "Preparing your private report download…");
    try {
      const format = button.dataset.export;
      const response = await request("/api/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ report_json: JSON.stringify(state.report), format }),
      });
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `rolelens-${state.report.id.slice(0, 8)}.${format}`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setBusy(
        false,
        format === "html"
          ? "Report downloaded. Open the HTML file and use your browser's Print / Save as PDF."
          : "Report downloaded. Store it privately.",
      );
    } catch (error) {
      setBusy(false);
      showError(error);
    }
  }),
);
