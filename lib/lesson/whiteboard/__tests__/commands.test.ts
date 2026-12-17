import { describe, expect, it } from "vitest";
import { matchNotebookCommand, matchWhiteboardCommand } from "../commands";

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

describe("matchWhiteboardCommand — «اشرحلي على السبورة»", () => {
  it("أمر بجزئية محددة ⇒ التركيز هو الجزئية", () => {
    expect(matchWhiteboardCommand("اشرحلي دورة كريبس على السبورة")).toEqual({
      focus: "دورة كريبس",
      deictic: false,
    });
    expect(matchWhiteboardCommand("وريني قانون نيوتن التاني على البورد")).toEqual({
      focus: "قانون نيوتن التاني",
      deictic: false,
    });
  });

  it("«الجزئية دي» ⇒ إشارة للتحديد — الفوكس من tutorSelection", () => {
    expect(matchWhiteboardCommand("اشرحلي الجزئية دي على السبورة")).toEqual({ focus: "", deictic: true });
    expect(matchWhiteboardCommand("ارسم الفقرة دي على السبورة")).toEqual({ focus: "", deictic: true });
  });

  it("أمر من غير جزئية ⇒ شرح كامل", () => {
    expect(matchWhiteboardCommand("اشرح على السبورة")).toEqual({ focus: "", deictic: false });
  });

  it("الصوت الملفوف في «اشرح لي النص ده: «...»» — بيتطابق من المقتبس", () => {
    expect(
      matchWhiteboardCommand('اشرح لي النص ده اللي حددته من الدرس:\n«اشرحلي التمثيل الضوئي على السبورة»')
    ).toEqual({ focus: "التمثيل الضوئي", deictic: false });
  });

  it("تمهيد لطيف مسموح — «ممكن اشرحلي…»", () => {
    expect(matchWhiteboardCommand("ممكن اشرحلي التحليل العددي على السبورة")).toEqual({
      focus: "التحليل العددي",
      deictic: false,
    });
  });

  it("جمل عادية فيها «شرح» و«سبورة» مش أوامر ⇒ null", () => {
    expect(matchWhiteboardCommand("الشرح اللي على السبورة حلو")).toBeNull();
    expect(matchWhiteboardCommand("إيه رأيك في السبورة؟")).toBeNull();
    expect(matchWhiteboardCommand("")).toBeNull();
  });
});
