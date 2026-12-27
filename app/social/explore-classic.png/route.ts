import { renderCard } from "../card";

export const dynamic = "force-static";

export function GET() {
  return renderCard("explore");
}
