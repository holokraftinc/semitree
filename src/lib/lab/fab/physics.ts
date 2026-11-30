/**
 * Process physics used by the manufacturing lab. Every function is a
 * first-order textbook model, chosen to show the right trends and rough
 * magnitudes. None of them is a process simulator, and the lab says so.
 */

const K_B = 8.617e-5; // Boltzmann constant, eV/K
const Q = 1.602e-19; // elementary charge, C
const kT = (tempC: number) => K_B * (tempC + 273.15);

/* ------------------------------- Oxidation ------------------------------- */

export type OxidationAmbient = "dry" | "wet";

/**
 * Deal–Grove rate constants for (100) silicon (Plummer, Deal & Griffin,
 * "Silicon VLSI Technology", table 6-2; B/A for (111) divided by 1.68).
 * Returns B in µm²/h and B/A in µm/h.
 */
export function dealGroveConstants(ambient: OxidationAmbient, tempC: number): { B: number; BA: number } {
  const t = kT(tempC);
  if (ambient === "dry") return { B: 772 * Math.exp(-1.23 / t), BA: (6.23e6 * Math.exp(-2.0 / t)) / 1.68 };
  return { B: 386 * Math.exp(-0.78 / t), BA: (1.63e8 * Math.exp(-2.05 / t)) / 1.68 };
}

/**
 * Oxide thickness (nm) after `minutes` of oxidation, starting from an
 * existing oxide of `initialNm`. Deal–Grove: x² + A·x = B·(t + τ).
 * Leaves out the fast initial regime of thin dry oxides (< ≈ 25 nm).
 */
export function oxideThickness(ambient: OxidationAmbient, tempC: number, minutes: number, initialNm = 0): number {
  const { B, BA } = dealGroveConstants(ambient, tempC);
  const A = B / BA; // µm
  const xi = initialNm / 1000;
  const tau = (xi * xi + A * xi) / B; // h
  const t = Math.max(0, minutes) / 60 + tau;
  const x = (A / 2) * (Math.sqrt(1 + (4 * B * t) / (A * A)) - 1);
  return x * 1000;
}

/** Thermal oxide consumes silicon: each nm of oxide uses ≈ 0.44 nm of the silicon below. */
export const SI_CONSUMED_PER_OXIDE = 0.44;

/* ---------------------------- Photolithography ---------------------------- */

/** Spin-coated resist thickness (nm): t ∝ 1/√ω, calibrated to ≈ 1 µm at 3000 rpm for a typical i-line resist. */
export function resistThickness(rpm: number, nmAt3000 = 1000): number {
  return nmAt3000 * Math.sqrt(3000 / Math.max(500, rpm));
}

export const EXPOSURE_SOURCES = {
  "g-line": { wavelength: 436, name: "g-line mercury lamp, 436 nm" },
  "i-line": { wavelength: 365, name: "i-line mercury lamp, 365 nm" },
  KrF: { wavelength: 248, name: "KrF excimer laser, 248 nm" },
  ArF: { wavelength: 193, name: "ArF excimer laser, 193 nm" },
} as const;
export type ExposureSource = keyof typeof EXPOSURE_SOURCES;

/**
 * Image blur of the projection lens, as the sigma (nm) of a Gaussian point
 * spread. A Gaussian is a rough stand-in for the real partially coherent image.
 */
export function imageBlurSigma(wavelengthNm: number, na: number): number {
  return (0.25 * wavelengthNm) / na;
}

/* -------------------------------- Implants -------------------------------- */

export type Dopant = "boron" | "phosphorus" | "arsenic";
export const DOPANTS: Record<Dopant, { symbol: string; type: "p" | "n"; name: string }> = {
  boron: { symbol: "B", type: "p", name: "Boron" },
  phosphorus: { symbol: "P", type: "n", name: "Phosphorus" },
  arsenic: { symbol: "As", type: "n", name: "Arsenic" },
};

/**
 * Projected range Rp and straggle ΔRp in silicon (nm) at an energy in keV.
 * Power-law fits to the LSS range tables (Gibbons, Johnson & Mylroie),
 * within ≈ 20 % between 10 and 200 keV.
 */
export function implantRange(dopant: Dopant, keV: number): { rp: number; drp: number } {
  const e = Math.max(1, keV);
  switch (dopant) {
    case "boron":
      return { rp: 3.6 * e ** 0.966, drp: 2.4 * e ** 0.74 };
    case "phosphorus":
      return { rp: 1.45 * e ** 0.966, drp: 0.95 * e ** 0.84 };
    case "arsenic":
      return { rp: 1.0 * e ** 0.886, drp: 0.55 * e ** 0.78 };
  }
}

/** Peak concentration (cm⁻³) of a Gaussian implant: dose / (√(2π)·σ). */
export function peakConcentration(doseCm2: number, sigmaNm: number): number {
  return doseCm2 / (Math.sqrt(2 * Math.PI) * sigmaNm * 1e-7);
}

/** Intrinsic diffusivity (cm²/s) at temperature. Plummer table 7-5; high-concentration effects are left out. */
export function diffusivity(dopant: Dopant, tempC: number): number {
  const t = kT(tempC);
  const [d0, ea] = dopant === "boron" ? [0.76, 3.46] : dopant === "phosphorus" ? [4.7, 3.68] : [9.17, 3.99];
  return d0 * Math.exp(-ea / t);
}

/** Diffusion length √(2·D·t) in nm for an anneal. */
export function diffusionLength(dopant: Dopant, tempC: number, seconds: number): number {
  return Math.sqrt(2 * diffusivity(dopant, tempC) * Math.max(0, seconds)) * 1e7;
}

/**
 * Relative stopping power of a masking film compared with silicon: an ion
 * goes 1/f times as far in it. Rough, density-based.
 */
export const STOPPING: Record<string, number> = {
  oxide: 1.0,
  "gate-dielectric": 2.4,
  poly: 1.0,
  spacer: 1.3,
  resist: 0.55,
  "resist-exposed": 0.55,
  ild: 1.0,
  liner: 2.2,
  tungsten: 4.5,
  imd: 0.8,
  barrier: 4,
  copper: 3.4,
  void: 0,
};

/* ------------------------------ Silicon crystal ----------------------------- */

/** Hole mobility in p-type silicon (cm²/V·s), Caughey–Thomas fit. */
export function holeMobility(naCm3: number): number {
  return 54.3 + (470.5 - 54.3) / (1 + (naCm3 / 2.35e17) ** 0.88);
}
/** Electron mobility in n-type silicon (cm²/V·s), Caughey–Thomas fit. */
export function electronMobility(ndCm3: number): number {
  return 68.5 + (1414 - 68.5) / (1 + (ndCm3 / 9.2e16) ** 0.711);
}
/** Resistivity (Ω·cm) of silicon doped to `n` cm⁻³. */
export function resistivity(n: number, type: "p" | "n"): number {
  const mu = type === "p" ? holeMobility(n) : electronMobility(n);
  return 1 / (Q * mu * n);
}
/** Doping (cm⁻³) that gives a resistivity, by bisection on the log scale. */
export function dopingForResistivity(ohmCm: number, type: "p" | "n"): number {
  let lo = 1e12;
  let hi = 1e21;
  for (let i = 0; i < 80; i++) {
    const mid = Math.sqrt(lo * hi);
    if (resistivity(mid, type) > ohmCm) lo = mid;
    else hi = mid;
  }
  return Math.sqrt(lo * hi);
}

/** Equilibrium segregation coefficient k0 = C_solid / C_liquid in silicon. */
export const SEGREGATION: Record<Dopant, number> = { boron: 0.8, phosphorus: 0.35, arsenic: 0.3 };

/**
 * Dopant concentration in the crystal at solidified fraction g (0 = seed end),
 * relative to the seed end. Scheil (normal freezing) equation:
 * Cs = k0·C0·(1 − g)^(k0 − 1).
 */
export function scheilRatio(dopant: Dopant, g: number): number {
  const k = SEGREGATION[dopant];
  return (1 - Math.min(0.99, Math.max(0, g))) ** (k - 1);
}

export const SILICON = {
  meltingPointC: 1414,
  /** Solid density, g/cm³. */
  densitySolid: 2.33,
  /** Liquid density, g/cm³ (denser than the solid, like water). */
  densityLiquid: 2.57,
};

/** Cylinder length (mm) of a silicon ingot of mass `kg` and diameter `mm`. */
export function ingotLength(kg: number, diameterMm: number): number {
  const r = diameterMm / 20; // cm
  return ((kg * 1000) / (SILICON.densitySolid * Math.PI * r * r)) * 10;
}

/* ------------------------------ Wafers (SEMI) ------------------------------ */

export const WAFER_SIZES = [150, 200, 300] as const;
export type WaferDiameter = (typeof WAFER_SIZES)[number];

/** Nominal wafer dimensions (SEMI M1). 150 mm wafers use a primary flat; 200 and 300 mm use a notch. */
export const WAFER_SPEC: Record<WaferDiameter, { thicknessUm: number; orientation: "notch" | "flat"; flatLengthMm?: number; notchDepthMm?: number; typicalEdgeExclusionMm: number; czChargeKg: number; crucibleMm: number }> = {
  150: { thicknessUm: 675, orientation: "flat", flatLengthMm: 57.5, typicalEdgeExclusionMm: 5, czChargeKg: 45, crucibleMm: 406 },
  200: { thicknessUm: 725, orientation: "notch", notchDepthMm: 1, typicalEdgeExclusionMm: 3, czChargeKg: 100, crucibleMm: 610 },
  300: { thicknessUm: 775, orientation: "notch", notchDepthMm: 1, typicalEdgeExclusionMm: 2, czChargeKg: 300, crucibleMm: 813 },
};

/** Material removed after slicing, µm per wafer: lapping/grinding, damage etch and polishing together. */
export const PREP_REMOVAL_UM = { grind: 70, etch: 20, polish: 12 };

/** Wafers cut from `ingotMm` of ingot. Each cut uses the as-sliced thickness plus the wire's kerf. */
export function wafersFromIngot(ingotMm: number, finalUm: number, kerfUm: number): { wafers: number; slicedUm: number; kerfLoss: number } {
  const slicedUm = finalUm + PREP_REMOVAL_UM.grind + PREP_REMOVAL_UM.etch + PREP_REMOVAL_UM.polish;
  const pitch = (slicedUm + kerfUm) / 1000;
  return { wafers: Math.floor(ingotMm / pitch), slicedUm, kerfLoss: kerfUm / (slicedUm + kerfUm) };
}

/* ----------------------------------- CMP ----------------------------------- */

/** Preston equation: removal rate (nm/min) = Kp·P·V. Kp ≈ 1.4×10⁻¹³ Pa⁻¹ for oxide (fitted to ≈ 200 nm/min at 24 kPa and 1 m/s). */
export function prestonRate(pressureKPa: number, velocityMs: number, kp = 1.39e-13): number {
  return kp * pressureKPa * 1e3 * velocityMs * 1e9 * 60;
}

/* ------------------------------- Deposition -------------------------------- */

/**
 * Deposition techniques the lab compares. Conformality is the sidewall to
 * top thickness ratio on a step; rates are typical orders of magnitude.
 */
export const DEPOSITION = {
  ald: { name: "ALD (atomic layer deposition)", conformality: 1, rate: "≈ 0.1 nm per cycle", temperature: "≈ 200–350 °C", note: "Self-limiting surface reactions, one atomic layer per cycle: perfect coverage, slow." },
  lpcvd: { name: "LPCVD (low-pressure CVD)", conformality: 0.95, rate: "≈ 2–20 nm/min", temperature: "≈ 600–800 °C", note: "Gas reacts on hot surfaces in a furnace tube: very even coverage, needs high temperature." },
  pecvd: { name: "PECVD (plasma-enhanced CVD)", conformality: 0.55, rate: "≈ 100–500 nm/min", temperature: "≈ 300–400 °C", note: "A plasma supplies the energy, so it runs cooler and faster, with thinner sidewalls." },
  pvd: { name: "PVD (sputtering)", conformality: 0.25, rate: "≈ 10–100 nm/min", temperature: "≈ 25–300 °C", note: "Atoms knocked off a target fly in straight lines: thin on sidewalls, used mainly for metals." },
} as const;
export type DepositionTechnique = keyof typeof DEPOSITION;
