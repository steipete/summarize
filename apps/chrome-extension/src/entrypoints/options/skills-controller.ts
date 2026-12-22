import {
  deleteSkill,
  getSkill,
  listSkills,
  type Skill,
  saveSkill,
} from "../../automation/skills-store";
import type { LocalizedText } from "../../lib/i18n";
import { setText as setUiText, message as uiMessage } from "../../lib/i18n";
import { extensionMessage } from "../../lib/i18n";

type SkillConflict = { skill: Skill; selected: boolean };

function skillDetails(skill: Skill) {
  function field(className: string, text: string) {
    const el = document.createElement("div");
    el.className = className;
    el.dataset.localeIgnore = "true";
    setUiText(el, text);
    return el;
  }
  return {
    name: field("skillName", skill.name),
    domains: field("skillDomains", skill.domainPatterns.join(", ")),
    desc: field("skillDescription", skill.shortDescription),
  };
}

function actionButton(label: LocalizedText, onClick: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "miniButton";
  setUiText(button, label);
  button.addEventListener("click", onClick);
  return button;
}

function skillField(
  label: LocalizedText,
  value: string,
  onInput?: (value: string) => void,
  rows = 0,
) {
  const field = document.createElement("label");
  const caption = document.createElement("span");
  setUiText(caption, label);
  const input = rows ? document.createElement("textarea") : document.createElement("input");
  if (input instanceof HTMLTextAreaElement) input.rows = rows;
  else input.type = "text";
  input.value = value;
  if (onInput) input.addEventListener("input", () => onInput(input.value));
  else input.disabled = true;
  field.append(caption, input);
  return field;
}

export function createSkillsController({
  elements,
  setStatus,
  flashStatus,
}: {
  elements: {
    searchEl: HTMLInputElement;
    listEl: HTMLDivElement;
    emptyEl: HTMLDivElement;
    conflictsEl: HTMLDivElement;
    exportBtn: HTMLButtonElement;
    importBtn: HTMLButtonElement;
  };
  setStatus: (text: LocalizedText) => void;
  flashStatus: (text: LocalizedText, duration?: number) => void;
}) {
  let skillsCache: Skill[] = [];
  let skillsFiltered: Skill[] = [];
  let skillsSearchQuery = "";
  let editingSkill: Skill | null = null;
  let importConflicts: SkillConflict[] = [];
  let importedSkills: Skill[] = [];

  const updateSkillsEmptyState = () => {
    setUiText(
      elements.emptyEl,
      skillsSearchQuery
        ? uiMessage("no.skills.match.your.search")
        : uiMessage("no.skills.created.yet"),
    );
    elements.emptyEl.hidden = skillsFiltered.length > 0 || importConflicts.length > 0;
  };

  const updateSkillDraft = (patch: Partial<Skill>) => {
    if (!editingSkill) return;
    editingSkill = { ...editingSkill, ...patch };
  };

  const loadSkills = async () => {
    skillsCache = (await listSkills()).sort((a, b) => a.name.localeCompare(b.name));
    filterSkills();
  };

  const deleteSkillWithPrompt = async (skill: Skill) => {
    if (!confirm(extensionMessage("skills.deleteConfirm", { name: skill.name }))) return;
    await deleteSkill(skill.name);
    editingSkill = null;
    await loadSkills();
  };

  const saveEditingSkill = async () => {
    if (!editingSkill) return;
    const now = new Date().toISOString();
    const toSave: Skill = {
      ...editingSkill,
      createdAt: editingSkill.createdAt || now,
      lastUpdated: now,
    };
    await saveSkill(toSave);
    editingSkill = null;
    await loadSkills();
  };

  const performImport = async (skills: Skill[]) => {
    const skip = new Set(importConflicts.filter((c) => !c.selected).map((c) => c.skill.name));
    const toImport = skills.filter((skill) => !skip.has(skill.name));
    for (const skill of toImport) {
      await saveSkill(skill);
    }
    importConflicts = [];
    importedSkills = [];
    await loadSkills();
    flashStatus(uiMessage("skills.imported", { count: toImport.length }));
  };

  const renderSkills = () => {
    elements.listEl.replaceChildren();
    elements.conflictsEl.replaceChildren();

    if (importConflicts.length > 0) {
      elements.conflictsEl.hidden = false;
      const title = document.createElement("div");
      title.className = "skillName";
      setUiText(title, uiMessage("skills.importConflicts"));
      const hint = document.createElement("div");
      hint.className = "hint";
      setUiText(hint, uiMessage("select.which.skills.should.overwrite.existing.entries"));
      const list = document.createElement("div");
      list.className = "skillsConflictsList";

      importConflicts.forEach((conflict, index) => {
        const row = document.createElement("label");
        row.className = "skillsConflictItem";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = conflict.selected;
        checkbox.addEventListener("change", () => {
          importConflicts[index] = { ...conflict, selected: checkbox.checked };
        });

        const content = document.createElement("div");
        content.style.display = "grid";
        content.style.gap = "2px";

        const { name, domains, desc } = skillDetails(conflict.skill);
        content.append(name, domains, desc);
        row.append(checkbox, content);
        list.append(row);
      });

      const actions = document.createElement("div");
      actions.className = "skillsConflictActions";
      actions.append(
        actionButton(uiMessage("cancel"), () => {
          importConflicts = [];
          importedSkills = [];
          renderSkills();
        }),
        actionButton(uiMessage("import.selected"), () => void performImport(importedSkills)),
      );

      elements.conflictsEl.append(title, hint, list, actions);
      updateSkillsEmptyState();
      return;
    }

    elements.conflictsEl.hidden = true;

    for (const skill of skillsFiltered) {
      if (editingSkill && editingSkill.name === skill.name) {
        const editor = document.createElement("div");
        editor.className = "skillEditor";

        const heading = document.createElement("div");
        heading.className = "skillName";
        setUiText(heading, uiMessage("skills.editHeading", { name: editingSkill.name }));

        const actionRow = document.createElement("div");
        actionRow.className = "skillActions";
        actionRow.append(
          actionButton(uiMessage("cancel"), () => {
            editingSkill = null;
            renderSkills();
          }),
          actionButton(uiMessage("save"), () => void saveEditingSkill()),
        );
        editor.append(
          heading,
          skillField(uiMessage("name"), editingSkill.name),
          skillField(
            uiMessage("domain.patterns.comma.separated"),
            editingSkill.domainPatterns.join(", "),
            (value) => {
              const domainPatterns = value
                .split(",")
                .map((pattern) => pattern.trim())
                .filter(Boolean);
              updateSkillDraft({ domainPatterns });
            },
          ),
          skillField(
            uiMessage("short.description"),
            editingSkill.shortDescription,
            (shortDescription) => updateSkillDraft({ shortDescription }),
          ),
          skillField(
            uiMessage("description.markdown"),
            editingSkill.description,
            (description) => updateSkillDraft({ description }),
            4,
          ),
          skillField(
            uiMessage("examples.javascript"),
            editingSkill.examples,
            (examples) => updateSkillDraft({ examples }),
            4,
          ),
          skillField(
            uiMessage("library.code"),
            editingSkill.library,
            (library) => updateSkillDraft({ library }),
            8,
          ),
          actionRow,
        );
        elements.listEl.append(editor);
        continue;
      }

      const card = document.createElement("div");
      card.className = "skillCard";

      const header = document.createElement("div");
      header.className = "skillHeader";

      const { name, domains, desc } = skillDetails(skill);
      header.append(name, domains);
      const actions = document.createElement("div");
      actions.className = "skillActions";
      actions.append(
        actionButton(uiMessage("edit"), () => {
          editingSkill = { ...skill };
          renderSkills();
        }),
        actionButton(uiMessage("delete"), () => void deleteSkillWithPrompt(skill)),
      );

      card.append(header, desc, actions);
      elements.listEl.append(card);
    }

    updateSkillsEmptyState();
  };

  const filterSkills = () => {
    const query = skillsSearchQuery.toLowerCase();
    skillsFiltered = skillsCache.filter(
      (skill) =>
        skill.name.toLowerCase().includes(query) ||
        skill.shortDescription.toLowerCase().includes(query) ||
        skill.domainPatterns.some((pattern) => pattern.toLowerCase().includes(query)),
    );
    renderSkills();
  };

  const coerceSkill = (raw: unknown): Skill | null => {
    if (!raw || typeof raw !== "object") return null;
    const obj = raw as Record<string, unknown>;
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    if (!name) return null;
    const domainPatterns = Array.isArray(obj.domainPatterns)
      ? obj.domainPatterns.map((pattern) => String(pattern).trim()).filter(Boolean)
      : [];
    const createdAt = typeof obj.createdAt === "string" ? obj.createdAt : new Date().toISOString();
    const lastUpdated = typeof obj.lastUpdated === "string" ? obj.lastUpdated : createdAt;
    return {
      name,
      domainPatterns,
      shortDescription: typeof obj.shortDescription === "string" ? obj.shortDescription : "",
      description: typeof obj.description === "string" ? obj.description : "",
      examples: typeof obj.examples === "string" ? obj.examples : "",
      library: typeof obj.library === "string" ? obj.library : "",
      createdAt,
      lastUpdated,
    };
  };

  const exportSkills = async () => {
    const all = await listSkills();
    const json = JSON.stringify(all, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `summarize-skills-${new Date().toISOString().split("T")[0]}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importSkills = async () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.addEventListener("change", () => {
      void (async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          const parsed = JSON.parse(text);
          if (!Array.isArray(parsed)) {
            setStatus(uiMessage("invalid.skills.file.expected.an.array"));
            return;
          }
          const incoming = parsed
            .map(coerceSkill)
            .filter((skill): skill is Skill => Boolean(skill));
          importedSkills = incoming;

          const conflicts: SkillConflict[] = [];
          for (const skill of incoming) {
            const existing = await getSkill(skill.name);
            if (existing) conflicts.push({ skill, selected: true });
          }

          if (conflicts.length > 0) {
            importConflicts = conflicts;
            renderSkills();
            return;
          }

          await performImport(incoming);
        } catch (error) {
          setStatus(
            uiMessage("skills.importFailed", {
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }
      })();
    });
    input.click();
  };

  return {
    bind() {
      elements.searchEl.addEventListener("input", () => {
        skillsSearchQuery = elements.searchEl.value.trim();
        filterSkills();
      });
      elements.exportBtn.addEventListener("click", () => {
        void exportSkills();
      });
      elements.importBtn.addEventListener("click", () => {
        void importSkills();
      });
    },
    load: loadSkills,
  };
}
