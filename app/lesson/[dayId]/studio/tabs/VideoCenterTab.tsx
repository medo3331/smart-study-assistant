"use client";

import VideoCenter from "../video/VideoCenter";

/** خطوة «افهم» — قسم فيديو الدرس: البحث lazy جوه VideoCenter (صفر نداء عند تحميل الصفحة). */
export default function VideoCenterTab({
  subject,
  topic,
  learningStyle,
  open,
}: {
  subject: string;
  topic: string;
  learningStyle: string;
  /** الفيديو مش تاب مستقل — `open` بيتحكم في ظهوره (قسم مطوي جوه خطوة افهم). */
  open?: boolean;
}) {
  return <VideoCenter subject={subject} lesson={topic} learningStyle={learningStyle} open={open} />;
}
