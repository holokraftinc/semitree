/**
 * Scene theme: the colours of the backdrop, grid, lighting and DOM labels.
 *
 * The engine imports nothing from the host site, so hosts pass a theme in
 * (Semitree reads its design tokens and passes plain colour strings, see
 * src/components/lab/useLabTheme.ts). Without a theme the engine keeps its
 * original dark look, so other hosts are unaffected.
 */
export interface EngineTheme {
  /** "light" or "dark": picks the lighting rig and the label style. */
  mode: "light" | "dark";
  /** Canvas background and fog colour (any CSS colour Three.js accepts). */
  background: string;
  /** Minor and major grid line colours. */
  gridCell: string;
  gridSection: string;
  /** Opacity of the shadow-catcher floor. */
  shadowOpacity: number;
}

export const DARK_ENGINE_THEME: EngineTheme = {
  mode: "dark",
  background: "#070b14",
  gridCell: "#1b2536",
  gridSection: "#2b3a52",
  shadowOpacity: 0.38,
};

export const LIGHT_ENGINE_THEME: EngineTheme = {
  mode: "light",
  background: "#f8fafc",
  gridCell: "#e2e8f0",
  gridSection: "#cbd5e1",
  shadowOpacity: 0.16,
};
