import { describe, expect, it } from "vitest";
import { matchNotebookCommand } from "../commands";

describe("matchNotebookCommand", () => {
  it("أوامر كتابة الشرح — صيغ مصرية وفصحى", () => {
    expect(matchNotebookCommand("اكتب الشرح في النوتة")).toBe("note_explanation");
    expect(matchNotebookCommand("احفظ الملخص في المفكرة")).toBe("note_explanation");
    expect(matchNotebookCommand("سجل الدرس في الدفتر")).toBe("note_explanation");
    expect(matchNotebookCommand("خلي الشرح في النوتة")).toBe("note_explanation");
  });

  it("أوامر السبورة — أخص من الشرح لو اتذكرت معًا", () => {
    expect(matchNotebookCommand("احفظ السبورة في النوتة")).toBe("note_board");
    expect(matchNotebookCommand("اكتب اللوحة في المفكرة")).toBe("note_board");
    expect(matchNotebookCommand("نقل الرسمة للنوتة")).toBe("note_board");
    expect(matchNotebookCommand("احفظ الشرح والسبورة في النوتة")).toBe("note_board");
  });

  it("الصوت بيوصل ملفوفًا في «اشرح لي النص ده: «...»» — بنطارد المقتبس", () => {
    expect(matchNotebookCommand('اشرح لي النص ده اللي حددته من الدرس:\n«احفظ السبورة في النوتة»')).toBe("note_board");
    expect(matchNotebookCommand('اشرح لي النص ده اللي حددته من الدرس:\n«اكتب الشرح في النوتة»')).toBe("note_explanation");
  });

  it("التطبيع: الهمزات والتاء المربوطة والياء المتطرفة", () => {
    expect(matchNotebookCommand("أحفظ الشرح في النوته")).toBe("note_explanation");
    expect(matchNotebookCommand("احفظ السبورة في النوتــة")).toBe("note_board");
  });

  it("مش أوامر ⇒ null وتريح للـ AI عادي", () => {
    expect(matchNotebookCommand("اشرحلي دورة كريبس")).toBeNull();
    expect(matchNotebookCommand("احفظ كلمة السر بتاعي")).toBeNull(); // فعل من غير هدف نوتة
    expect(matchNotebookCommand("النوتة فيها إيه؟")).toBeNull(); // هدف من غير فعل أمر
    expect(matchNotebookCommand("")).toBeNull();
  });
});
