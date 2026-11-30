import type { ComponentEducation } from "../../types";

/**
 * Educational text shared by the three transistor models (planar MOSFET,
 * FinFET, gate-all-around). Architecture-specific sentences are passed in.
 */

type Arch = "planar" | "finfet" | "gaa" | "nanowire";

const ARCH_GATE: Record<Arch, string> = {
  planar: "The gate sits on one face of the channel only, so at very short lengths the drain starts to influence the channel too (short-channel effects).",
  finfet: "The gate wraps three sides of each fin, giving much stronger control than a planar gate and allowing shorter gates with lower leakage.",
  gaa: "The gate surrounds every nanosheet on all four sides: the strongest electrostatic control of the three architectures.",
  nanowire: "The gate wraps completely around each round nanowire. A cylinder gives the most uniform field of any shape, which is why nanowires were the first gate-all-around research devices; their small width limits drive current, so production moved to wider nanosheets.",
};

const ARCH_CHANNEL: Record<Arch, { beginner: string; engineering: string; dims: string }> = {
  planar: {
    beginner: "A very thin layer at the silicon surface under the gate. When the gate is on, electrons gather here and form a path from source to drain.",
    engineering: "Inversion layer only a few nm deep at the Si/SiO₂ (or high-k) interface; width is set by the active region.",
    dims: "Gate length ≈ 30 nm here (planar devices reached ≈ 20–30 nm)",
  },
  finfet: {
    beginner: "Thin silicon fins standing up from the wafer. The channel forms on their top and sides under the gate.",
    engineering: "Effective width ≈ 2·Hfin + Wfin per fin; multiple fins give more drive current. Width is quantised in whole fins.",
    dims: "Fin ≈ 7 nm wide, ≈ 45 nm tall above isolation",
  },
  gaa: {
    beginner: "Stacked thin silicon sheets, like a tiny bookshelf, with the gate wrapped all the way around each sheet.",
    engineering: "Nanosheets released from a Si/SiGe superlattice; sheet width can be varied for drive strength, unlike fin count.",
    dims: "Sheets ≈ 30 nm wide, ≈ 6 nm thick, 3 stacked",
  },
  nanowire: {
    beginner: "Thin round silicon wires, stacked one above another, with the gate wrapped all the way around each wire.",
    engineering: "Cylindrical channels a few nm in diameter; the gate controls the whole circumference, but drive current per wire is small, so several are stacked.",
    dims: "Wires ≈ 8 nm in diameter, 3 stacked",
  },
};

export function transistorEdu(arch: Arch): Record<string, ComponentEducation> {
  const ch = ARCH_CHANNEL[arch];
  return {
    substrate: {
      purpose: "The crystal the transistor is built in.",
      function: "Provides the body (p-type for an n-channel device) the source, drain and channel sit in.",
      beginner: "The silicon base under everything.",
      engineering: "Lightly doped p-type bulk silicon; well and punch-through implants tune the body under the device.",
      process: "Wafer, then well implants and anneals.",
      related: ["sti"],
    },
    sti: {
      purpose: "Separate this transistor from its neighbours.",
      function: "Oxide isolation stops leakage between devices.",
      beginner: "Insulating glass around the transistor.",
      engineering: "Shallow trench isolation; in fin and sheet processes it also sets the exposed fin height.",
      process: "Trench etch, oxide fill, CMP, recess.",
      related: ["substrate"],
    },
    channel: {
      purpose: "The region current flows through when the transistor is on.",
      function: "Gate voltage turns it from an insulator into a conductor between source and drain.",
      beginner: ch.beginner,
      engineering: ch.engineering,
      dimensions: ch.dims,
      process: arch === "gaa" ? "Si/SiGe epitaxial stack, patterned; SiGe removed later to release the sheets." : arch === "nanowire" ? "Si/SiGe stack patterned into narrow lines; SiGe removed and the wires rounded by oxidation or hydrogen anneal." : arch === "finfet" ? "Fins patterned by self-aligned multiple patterning and etch." : "The original silicon surface, cleaned and doped.",
      related: ["gate", "source", "drain"],
    },
    gate: {
      purpose: "The control terminal: it switches the transistor on and off.",
      function: "A voltage on the gate creates an electric field that pulls electrons into the channel.",
      beginner: "The switch's handle. Apply a voltage and current can flow; remove it and current stops.",
      engineering: ARCH_GATE[arch],
      process: "Gate-last: a dummy gate defines the shape, then is replaced by high-k dielectric and metals.",
      related: ["gate-dielectric", "gate-metal", "channel"],
    },
    "gate-dielectric": {
      purpose: "Insulate the gate from the channel while letting its field through.",
      function: "Lets the gate's electric field reach the channel with almost no current leaking through.",
      beginner: "An ultra-thin insulating film between the gate and the silicon, only a few atoms thick.",
      engineering: "HfO₂-based high-k on a thin SiO₂ interlayer; equivalent oxide thickness ≈ 1 nm or less. High-k allows a physically thicker film with less tunnelling leakage.",
      dimensions: "≈ 1.5–2 nm",
      process: "Atomic layer deposition (ALD).",
      related: ["gate-metal", "channel"],
    },
    "gate-metal": {
      purpose: "Carry the gate voltage and set the switching threshold.",
      function: "Work-function metals set the threshold voltage; a fill metal lowers resistance.",
      beginner: "The metal part of the gate.",
      engineering: "Work-function metal stack (e.g. TiN / TiAl) chosen separately for n- and p-type devices, plus W or Co fill.",
      process: "ALD/PVD metal layers into the opening left by the dummy gate, then CMP.",
      related: ["gate-dielectric", "gate-contact"],
    },
    spacers: {
      purpose: "Separate the gate from the source and drain contacts.",
      function: "Insulate and set the gate-to-source/drain spacing, which affects capacitance and leakage.",
      beginner: "Insulating walls on each side of the gate.",
      engineering: arch === "gaa" || arch === "nanowire" ? "Outer spacers plus inner spacers between the sheets reduce gate-to-source/drain capacitance." : "Low-k nitride-based spacers formed by conformal deposition and anisotropic etch.",
      process: "Conformal deposition and directional etch.",
      related: ["gate", "source", "drain"],
    },
    source: {
      purpose: "Where electrons enter the channel.",
      function: "Heavily doped n-type region connected to ground (for an n-channel device).",
      beginner: "The 'in' side of the switch.",
      engineering: arch === "planar" ? "Implanted n+ region with shallow extensions under the spacer." : "Raised epitaxial Si:P grown on the fin or sheet ends, which also strains the channel.",
      process: arch === "planar" ? "Ion implantation and activation anneal." : "Selective epitaxial growth.",
      related: ["channel", "source-contact", "drain"],
    },
    drain: {
      purpose: "Where electrons leave the channel.",
      function: "Heavily doped n-type region at the higher voltage; current flows from drain to source (electrons the other way).",
      beginner: "The 'out' side of the switch.",
      engineering: "Mirror of the source; the drain field near the channel causes short-channel effects that better gate control limits.",
      process: arch === "planar" ? "Ion implantation and activation anneal." : "Selective epitaxial growth.",
      related: ["channel", "drain-contact", "source"],
    },
    "source-contact": {
      purpose: "Connect the source to the wiring.",
      function: "Low-resistance metal path from the source to M1 above.",
      beginner: "A metal post on the source.",
      engineering: "Trench contact with silicide at the interface; contact resistance is a large share of total resistance.",
      process: "Etch, silicide, liner, W/Co fill.",
      related: ["source"],
    },
    "drain-contact": {
      purpose: "Connect the drain to the wiring.",
      function: "Low-resistance metal path from the drain to M1.",
      beginner: "A metal post on the drain.",
      engineering: "Same structure as the source contact.",
      process: "Etch, silicide, liner, W/Co fill.",
      related: ["drain"],
    },
    "gate-contact": {
      purpose: "Connect the gate to the wiring.",
      function: "Brings the switching signal to the gate.",
      beginner: "A metal post on the gate.",
      engineering: "Gate contact, sometimes placed over the active area (COAG) to shrink cells.",
      process: "Etch to the gate metal, fill.",
      related: ["gate-metal"],
    },
  };
}

/** Attach shared education to components by id (and to children by their role). */
export function withEdu<T extends { id: string; edu?: ComponentEducation }>(list: T[], edu: Record<string, ComponentEducation>, roleOf: (id: string) => string = (id) => id): T[] {
  return list.map((c) => {
    const e = edu[roleOf(c.id)];
    if (!e || c.edu) return c;
    const ids = new Set(list.map((x) => x.id));
    return { ...c, edu: { ...e, related: e.related?.filter((r) => ids.has(r)) } };
  });
}
