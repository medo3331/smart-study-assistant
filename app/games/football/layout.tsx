import "./football.css";

/**
 * Layout عالم كرة القدم — بيحمّل هوية "Magic Football Night" (الملعب الليلي)
 * لكل صفحات /games/football من غير ما تلمس باقي تطبيق Magicly.
 */
export default function FootballLayout({ children }: { children: React.ReactNode }) {
  return <div className="fb">{children}</div>;
}
