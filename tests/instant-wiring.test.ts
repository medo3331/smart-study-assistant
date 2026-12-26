/**
 * Instant wiring (المرحلة الأولى + Wave 2C) — عقود ثابتة + اختبارات نقية.
 *
 * يثبّت:
 *   1. لينكات التنقل (NavRail / Hub / navbar / sitemap) بتشاور على
 *      /programming و /language-academy و /lab.
 *   2. صفحة /lab المستقلة: متصلة بـ /api/lab/exercises + LabPanel + حالة 401
 *      برابط رجوع لـ /lab + تنبيه لو مزوّد التنفيذ مش مفعّل.
 *   3. أدوات الطب: الـ placeholder اتشال، والتحويل الحقيقي لمساحة العمل/المحاضرات.
 *   4. بطاقة «أكاديمياتك» في التقدم مربوطة بالـ APIs وموجودة في حالتي
 *      الخطة الفاضية/الموجودة.
 *   5. تخصص اللغة متسجّل في SpecializationTools + روابط عميقة ?tab=.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import {
  SpecializationRegistry,
  resolveActiveSpecialization,
  type LessonSpecialization,
  type SpecializationContext,
} from "@/lib/education/specialization";

const root = join(__dirname, "..");
const read = (p: string) => readFileSync(join(root, p), "utf8").replace(/\r\n/g, "\n");

const navConfig = read("app/dashboard/components/nav-config.ts");
const navIcons = read("app/dashboard/components/nav-icons.ts");
const hubLinks = read("app/dashboard/components/hub-links.ts");
const unifiedNavbar = read("components/UnifiedNavbar.tsx");
const sitemap = read("app/sitemap.ts");
const labPage = read("app/lab/page.tsx");
const labDashboard = read("components/lab/LabDashboard.tsx");
const medicalTools = read("components/lesson/MedicalTools.tsx");
const progressPage = read("app/dashboard/progress/page.tsx");
const specializationTools = read("components/lesson/SpecializationTools.tsx");
const languageTools = read("components/lesson/LanguageTools.tsx");
const languageDashboard = read("components/language-academy/LanguageAcademyDashboard.tsx");

describe("instant wiring — navigation", () => {
  it("NAV_GROUPS contains the three new destinations", () => {
    for (const href of ['href: "/programming"', 'href: "/language-academy"', 'href: "/lab"']) {
      expect(navConfig).toContain(href);
    }
    for (const id of ['"programming"', '"languageAcademy"', '"lab"']) {
      expect(navConfig).toContain(id);
    }
  });

  it("NAV_ICONS covers the three new icon names", () => {
    expect(navIcons).toContain("programming: Code2");
    expect(navIcons).toContain("languageAcademy: Languages");
    expect(navIcons).toContain("lab: Terminal");
  });

  it("hub-links exposes the three destinations", () => {
    for (const href of ['href: "/programming"', 'href: "/language-academy"', 'href: "/lab"']) {
      expect(hubLinks).toContain(href);
    }
  });

  it("UnifiedNavbar hides global chrome on /language-academy and /lab", () => {
    expect(unifiedNavbar).toContain('"/language-academy"');
    expect(unifiedNavbar).toContain('"/lab"');
  });

  it("sitemap includes the three public pages", () => {
    expect(sitemap).toContain("${SITE_URL}/programming");
    expect(sitemap).toContain("${SITE_URL}/language-academy");
    expect(sitemap).toContain("${SITE_URL}/lab");
  });
});

describe("instant wiring — /lab standalone page", () => {
  it("page exports metadata + mounts LabDashboard with the shared execution flag", () => {
    expect(labPage).toContain("path: '/lab'");
    expect(labPage).toContain("import { isExecutionConfigured } from '@/lib/lab/execution-provider'");
    expect(labPage).toContain("LabDashboard executionConfigured={isExecutionConfigured()}");
    expect(labPage).toContain("export const dynamic = 'force-dynamic'");
  });

  it("LabDashboard lists exercises, handles 401, and opens LabPanel", () => {
    expect(labDashboard).toContain("/api/lab/exercises");
    expect(labDashboard).toContain("/login?next=/lab");
    expect(labDashboard).toContain("<LabPanel");
    expect(labDashboard).toContain("exerciseId={selected.id}");
    expect(labDashboard).toContain('if (res.status === 401)');
  });
});

describe("instant wiring — medical upload handoff", () => {
  it("removes the dead placeholder and hands off to real upload surfaces", () => {
    expect(medicalTools).not.toContain("UploadPlaceholder");
    expect(medicalTools).not.toContain("تحت التطوير");
    expect(medicalTools).toContain("UploadHandoff");
    expect(medicalTools).toContain("/dashboard/workspace?");
    expect(medicalTools).toContain('"tab", "files"');
    expect(medicalTools).toContain('href="/lectures"');
  });
});

describe("instant wiring — progress card", () => {
  it("fetches both academy summaries in parallel and renders the card in both states", () => {
    expect(progressPage).toContain("/api/academy/roadmap");
    expect(progressPage).toContain("/api/language-academy/dashboard");
    expect(progressPage).toContain("Promise.allSettled");
    expect(progressPage).toContain("function AcademiesSection");
    expect(progressPage.match(/<AcademiesSection/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(progressPage).toContain('href="/programming"');
    expect(progressPage).toContain('href="/language-academy"');
    expect(progressPage).toContain('href="/lab"');
  });
});

describe("instant wiring — language specialization in lesson tools", () => {
  it("registers languageSpecialization alongside medical + quantitative", () => {
    expect(specializationTools).toContain(
      'import { languageSpecialization } from "@/components/lesson/LanguageTools"',
    );
    expect(specializationTools).toContain("SpecializationRegistry.register(languageSpecialization)");
  });

  it("LanguageTools links to deep-linked language-academy tabs", () => {
    expect(languageTools).toContain('id: "language"');
    expect(languageTools).toContain("export const languageSpecialization");
    expect(languageTools).toContain("/api/language-academy/dashboard");
    expect(languageTools).toContain("/language-academy?tab=");
    expect(languageTools).toContain("/login?next=/language-academy");
  });

  it("language dashboard supports ?tab= deep links", () => {
    expect(languageDashboard).toContain("new URLSearchParams(window.location.search)");
    expect(languageDashboard).toContain('url.searchParams.set("tab", next)');
  });
});

describe("specialization resolution — language branch", () => {
  const languageSpec: LessonSpecialization = {
    id: "language",
    name: "Language (test)",
    priority: 10,
    renderTools: () => null,
  };
  const medicalSpec: LessonSpecialization = {
    id: "medical",
    name: "Medical (test)",
    priority: 10,
    renderTools: () => null,
  };

  const ctx = (subject: string): SpecializationContext => ({
    lesson: {
      dayId: "d1",
      topic: "Unit 1",
      description: "",
      subject,
      learningStyle: "visual",
    },
    profile: {},
    planProgress: null,
    supabase: null,
  });

  afterEach(() => {
    SpecializationRegistry.unregister("language");
    SpecializationRegistry.unregister("medical");
  });

  it("returns null for a language lesson when no language specialization is registered", () => {
    SpecializationRegistry.unregister("language");
    expect(resolveActiveSpecialization(ctx("English Grammar"))).toBeNull();
  });

  it("returns the registered language specialization for language subjects", () => {
    SpecializationRegistry.register(languageSpec);
    expect(resolveActiveSpecialization(ctx("English Grammar"))?.id).toBe("language");
    expect(resolveActiveSpecialization(ctx("لغة إنجليزية"))?.id).toBe("language");
  });

  it("medical still wins over language for medical subjects", () => {
    SpecializationRegistry.register(languageSpec);
    SpecializationRegistry.register(medicalSpec);
    expect(resolveActiveSpecialization(ctx("صيدلة"))?.id).toBe("medical");
    expect(resolveActiveSpecialization(ctx("English Grammar"))?.id).toBe("language");
  });

  it("unmatched subjects still resolve to null", () => {
    SpecializationRegistry.register(languageSpec);
    expect(resolveActiveSpecialization(ctx("History"))).toBeNull();
  });
});
