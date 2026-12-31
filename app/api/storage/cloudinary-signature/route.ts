import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  createCloudinaryUploadTicket,
  isCloudinaryConfigured,
  type CloudinaryResourceType,
} from "@/lib/storage/cloudinary";

const ALLOWED_RESOURCE_TYPES = new Set<CloudinaryResourceType>([
  "image",
  "video",
  "raw",
  "auto",
]);

/**
 * Issues a short-lived signed upload ticket so authenticated users can upload
 * files/recordings directly from the browser to Cloudinary without passing
 * large payloads through Vercel or hitting Supabase's 1GB storage limit.
 */
export async function POST(req: NextRequest) {
  if (!isCloudinaryConfigured()) {
    return NextResponse.json(
      { ok: false, error: "CLOUDINARY_NOT_CONFIGURED" },
      { status: 503 },
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "UNAUTHORIZED" },
      { status: 401 },
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    folder?: string;
    resourceType?: string;
  };

  const requestedType = (body.resourceType ?? "auto").toLowerCase() as CloudinaryResourceType;
  const resourceType: CloudinaryResourceType = ALLOWED_RESOURCE_TYPES.has(requestedType)
    ? requestedType
    : "auto";

  const safeFolder =
    typeof body.folder === "string" && /^[a-zA-Z0-9/_-]{1,60}$/.test(body.folder)
      ? `magicly/${body.folder}/${user.id}`
      : `magicly/uploads/${user.id}`;

  const ticket = createCloudinaryUploadTicket({
    folder: safeFolder,
    resourceType,
  });

  return NextResponse.json({
    ok: true,
    ...ticket,
  });
}
