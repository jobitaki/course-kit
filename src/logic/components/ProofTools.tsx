import { ToolsButton } from "../../app/components/ToolsPanel";
import { toolsForPlace, type PlaceAtHand } from "../tools";

/** The "Tools" button of a proof. `place`: what stands in front of the student. Only its shapes are looked at. */
export const ProofTools = ({ place }: { place: PlaceAtHand }) => <ToolsButton here={(open) => toolsForPlace(open, place)} />;
