/**
 * The fourteen manufacturing lessons of the Phase 5 brief (/labs/manufacturing/<id>).
 *
 * Each lesson is a window on the existing example flow in src/lib/lab/fab/flow.ts:
 * it names the flow steps it covers, so the 3D model, before/after views,
 * process animation, step explanations and cross-section all come from that
 * flow. This file adds what the brief asks for per lesson: purpose, beginner
 * and engineering summaries, materials, equipment, how real flows differ, and
 * a short knowledge check.
 *
 * Accuracy rules: the teaching flow is one example, not a production recipe;
 * every lesson says how real flows differ. Only general textbook facts here;
 * no proprietary or tool-specific process parameters.
 */
import type { Quiz } from "@/lib/learn/quiz";

export interface FabModule {
  id: string;
  n: number;
  title: string;
  short: string;
  /** Step ids of the example flow, in order. */
  steps: string[];
  purpose: string;
  beginner: string;
  engineering: string;
  materials: string[];
  equipment: string[];
  /** How real flows differ from the teaching sequence. */
  variation: string;
  quiz: Quiz;
}

const quiz = (id: string, title: string, questions: Quiz["questions"]): Quiz => ({
  id: `fab-${id}`,
  title: `Knowledge check: ${title}`,
  summary: `Three questions on ${title.toLowerCase()}.`,
  category: "manufacturing",
  sample: true,
  type: "module-end",
  difficulty: "easy",
  questions,
});

export const FAB_MODULES: FabModule[] = [
  {
    id: "silicon-purification",
    n: 1,
    title: "Silicon purification",
    short: "Purification",
    steps: ["feedstock"],
    purpose: "Turn sand-derived silicon into polysilicon pure enough for chips, with only a few foreign atoms per billion silicon atoms.",
    beginner: "Chips are made from silicon that starts as quartz, a form of sand. It is first melted with carbon to make silicon that is about 99 % pure, then turned into a gas, distilled and deposited again as ultra-pure chunks of polysilicon.",
    engineering: "Metallurgical-grade silicon (≈ 98–99 %) is converted to trichlorosilane (SiHCl₃), purified by distillation and decomposed on heated silicon rods in Siemens reactors, giving electronic-grade polysilicon of roughly 9N–11N purity.",
    materials: ["Quartzite (SiO₂) and carbon", "Metallurgical-grade silicon", "Trichlorosilane (SiHCl₃) and hydrogen", "Electronic-grade polysilicon"],
    equipment: ["Submerged arc furnace", "Distillation columns", "Siemens chemical vapour deposition reactors"],
    variation: "Some polysilicon is made in fluidised-bed reactors from silane instead of on Siemens rods. Purification happens at specialised polysilicon plants, not in the chip fab.",
    quiz: quiz("silicon-purification", "Silicon purification", [
      { id: "q1", kind: "mcq", prompt: "Why is silicon turned into trichlorosilane during purification?", options: ["To make it conduct better", "Because a liquid can be purified by distillation", "To add dopants", "To grow the crystal faster"], answer: 1, explanation: "Trichlorosilane is a liquid at room temperature, so impurities can be separated by distillation before the silicon is deposited again." },
      { id: "q2", kind: "true-false", prompt: "Electronic-grade polysilicon is about 99 % pure.", answer: false, explanation: "99 % is metallurgical grade. Electronic-grade polysilicon is around 99.9999999 % (9N) or purer." },
      { id: "q3", kind: "mcq", prompt: "What is the starting raw material for silicon?", options: ["Bauxite", "Quartzite (silicon dioxide)", "Graphite", "Germanium ore"], answer: 1, explanation: "Quartzite, a very pure form of SiO₂, is reduced with carbon in an arc furnace." },
    ]),
  },
  {
    id: "crystal-growth",
    n: 2,
    title: "Crystal growth",
    short: "Crystal",
    steps: ["melt", "neck", "growth", "ingot"],
    purpose: "Grow the pure silicon into one large single crystal with every atom lined up in the same lattice, and set its doping.",
    beginner: "The polysilicon is melted in a crucible. A small seed crystal is dipped in and slowly pulled up while turning, and the silicon freezes onto it in the same crystal pattern, forming a long cylinder called an ingot.",
    engineering: "Czochralski (CZ) growth: dopant is added to the melt, a thin Dash neck removes dislocations, then the diameter is grown out and held by controlling pull rate and heater power. Dopant segregation makes resistivity vary along the ingot.",
    materials: ["Electronic-grade polysilicon", "Boron or phosphorus dopant", "Seed crystal of known orientation", "Argon gas", "Quartz crucible in a graphite susceptor"],
    equipment: ["Czochralski crystal puller with graphite heaters", "Magnetic field system (common for large crystals)"],
    variation: "Float-zone growth, with no crucible, gives purer crystals for power devices and detectors. Many logic wafers also get an epitaxial layer grown on top later.",
    quiz: quiz("crystal-growth", "Crystal growth", [
      { id: "q1", kind: "mcq", prompt: "What sets the crystal orientation of the whole ingot?", options: ["The crucible shape", "The seed crystal", "The pull speed", "The dopant"], answer: 1, explanation: "Silicon freezes onto the seed in the seed's own lattice orientation." },
      { id: "q2", kind: "true-false", prompt: "The thin neck grown at the start helps remove dislocations.", answer: true, explanation: "Growing a thin, fast neck (the Dash neck) lets dislocations grow out before the full diameter is reached." },
      { id: "q3", kind: "mcq", prompt: "Where does the ingot's doping come from in Czochralski growth?", options: ["Ion implantation after slicing", "Dopant added to the melt", "The argon gas", "The seed only"], answer: 1, explanation: "Boron or phosphorus is added to the molten silicon and is built into the crystal as it grows." },
    ]),
  },
  {
    id: "wafer-slicing",
    n: 3,
    title: "Wafer slicing",
    short: "Slicing",
    steps: ["shape", "slice", "edge"],
    purpose: "Cut the ingot into thin wafers of an exact diameter, with an orientation mark and a rounded edge.",
    beginner: "The ingot is ground to an exact round size, marked with a small notch so machines know which way it faces, and sawn into hundreds of thin slices. Each slice's sharp edge is then rounded so it does not chip.",
    engineering: "The ingot is ground to diameter and given a notch (or flats on smaller wafers) aligned to a crystal direction, then sliced with a multi-wire saw. Each cut loses a kerf of silicon. Edge profiling reduces chipping and film build-up at the edge.",
    materials: ["Single-crystal ingot", "Wire and abrasive slurry or diamond-coated wire", "Cooling fluids"],
    equipment: ["Cylindrical grinder", "X-ray orientation tool", "Multi-wire saw", "Edge grinder"],
    variation: "Wafer diameter and thickness follow SEMI standards: 300 mm wafers are about 775 µm thick, smaller wafers are thinner. 150 mm and smaller wafers use flats rather than a notch.",
    quiz: quiz("wafer-slicing", "Wafer slicing", [
      { id: "q1", kind: "mcq", prompt: "What is the notch on a 300 mm wafer for?", options: ["It holds the wafer in the saw", "It marks the crystal orientation for alignment", "It is where testing starts", "It drains chemicals"], answer: 1, explanation: "The notch marks a crystal direction so every tool can orient the wafer the same way." },
      { id: "q2", kind: "true-false", prompt: "Some silicon is lost as kerf with every saw cut.", answer: true, explanation: "The saw wire removes a strip of silicon each cut, so the ingot yields fewer wafers than its length divided by wafer thickness." },
      { id: "q3", kind: "mcq", prompt: "Why is the wafer edge rounded?", options: ["To make it spin faster", "To reduce chipping and cracking during handling", "To increase the die count", "To mark the wafer type"], answer: 1, explanation: "A sharp edge chips easily and cracks can spread; a rounded profile is much stronger." },
    ]),
  },
  {
    id: "wafer-polishing",
    n: 4,
    title: "Wafer polishing",
    short: "Polishing",
    steps: ["lap", "etch", "polish", "clean"],
    purpose: "Remove saw damage and make the surface flat and mirror-smooth, then clean it so the first process steps start on a perfect surface.",
    beginner: "Sawing leaves the faces rough and damaged. The wafer is ground flat, the damaged layer is etched away, and one or both faces are polished to a mirror finish. It is then cleaned and checked for particles.",
    engineering: "Lapping or grinding sets flatness and thickness, a chemical etch removes the subsurface damage, and chemical mechanical polishing with a fine slurry gives a surface roughened only on the atomic scale. Cleaning removes particles, metals and organics.",
    materials: ["Abrasive slurries", "Etch chemistries", "Colloidal silica polishing slurry", "Ultra-pure water and cleaning chemicals"],
    equipment: ["Lapping or grinding machines", "Etch baths", "Polishing machines with pads", "Wet clean stations", "Surface particle scanners"],
    variation: "300 mm wafers are usually polished on both sides; smaller wafers are often polished on one side only. Prime wafers are bought from wafer makers, so this lesson happens before the wafer reaches the fab.",
    quiz: quiz("wafer-polishing", "Wafer polishing", [
      { id: "q1", kind: "mcq", prompt: "Why is the wafer etched after grinding?", options: ["To add a pattern", "To remove the damaged layer left by sawing and grinding", "To dope the surface", "To make it thicker"], answer: 1, explanation: "Mechanical steps leave a cracked, strained layer just below the surface; etching removes it." },
      { id: "q2", kind: "true-false", prompt: "Polishing combines chemistry and mechanical abrasion.", answer: true, explanation: "The slurry softens the surface chemically while the pad and particles remove it mechanically." },
      { id: "q3", kind: "mcq", prompt: "What does the final clean and inspection check for?", options: ["Particles and contamination on the surface", "Transistor speed", "Metal wiring", "Package fit"], answer: 0, explanation: "Particles and metal contamination would cause defects in later steps, so wafers are cleaned and scanned." },
    ]),
  },
  {
    id: "oxidation",
    n: 5,
    title: "Oxidation",
    short: "Oxidation",
    steps: ["oxidize"],
    purpose: "Grow a layer of silicon dioxide on the wafer, used here as an insulating field oxide and a mask.",
    beginner: "Heating silicon in oxygen or steam makes its surface turn into glass (silicon dioxide). The glass layer insulates and protects the silicon underneath.",
    engineering: "Thermal oxidation at roughly 800–1200 °C in dry O₂ or steam. The oxide grows into the silicon as well as upward: about 0.44 nm of silicon is consumed per nm of oxide. Growth follows the Deal–Grove model, linear at first and then limited by diffusion.",
    materials: ["Silicon wafer", "Oxygen or steam (wet oxidation)", "Silicon dioxide (product)"],
    equipment: ["Horizontal or vertical oxidation furnace", "Rapid thermal processing tools for thin oxides"],
    variation: "Thick isolation oxide in modern logic is made by shallow trench isolation (etch, deposit, polish) rather than by growing it as here. Very thin oxides are grown in rapid thermal tools.",
    quiz: quiz("oxidation", "Oxidation", [
      { id: "q1", kind: "mcq", prompt: "Which oxidation is faster?", options: ["Dry oxygen", "Wet (steam) oxidation", "They are the same", "Neither: oxide is always deposited"], answer: 1, explanation: "Water molecules diffuse through the oxide much faster than oxygen, so wet oxidation grows thick oxides quicker." },
      { id: "q2", kind: "true-false", prompt: "Thermal oxide grows partly into the silicon.", answer: true, explanation: "The oxide forms by consuming silicon, so about 44 % of its thickness lies below the original surface." },
      { id: "q3", kind: "mcq", prompt: "What is grown oxide used for in this flow?", options: ["Wiring", "Insulating and masking the silicon", "Doping the channel", "Polishing"], answer: 1, explanation: "Silicon dioxide insulates devices from each other and can mask regions from later steps." },
    ]),
  },
  {
    id: "photolithography",
    n: 6,
    title: "Photolithography",
    short: "Lithography",
    steps: ["coat", "bake", "align", "expose", "develop"],
    purpose: "Copy a pattern from a mask onto the wafer as openings in a light-sensitive film, so the next step acts only where the pattern says.",
    beginner: "The wafer is coated with photoresist, a film that changes when light hits it. Light shines through a mask with the circuit pattern. Where light reaches a positive resist it can be washed away, leaving the pattern as a stencil on the wafer.",
    engineering: "Spin-coat resist, soft bake, align the reticle to earlier layers, expose through a reduction lens (typically 4×) and develop. Resolution scales as k₁·λ/NA, so shorter wavelengths (KrF 248 nm, ArF 193 nm, EUV 13.5 nm) and higher numerical aperture print smaller features.",
    materials: ["Photoresist (positive or negative)", "Developer", "Reticle: chrome on quartz (absorber on a multilayer mirror for EUV)"],
    equipment: ["Coat and develop track", "Scanner or stepper with excimer laser or EUV source", "Overlay and critical-dimension metrology"],
    variation: "Leading-edge layers use immersion ArF with multiple patterning or EUV, while many other layers use older, cheaper exposure. Each layer has its own mask and recipe.",
    quiz: quiz("photolithography", "Photolithography", [
      { id: "q1", kind: "mcq", prompt: "What is the purpose of photoresist?", options: ["To insulate the transistor permanently", "To record the mask pattern and protect the wafer where it remains", "To polish the surface", "To add dopant atoms"], answer: 1, explanation: "Photoresist takes on the pattern from the light and acts as a temporary stencil for the following etch or implant; it is removed afterwards." },
      { id: "q2", kind: "mcq", prompt: "In a positive resist, which parts are removed by the developer?", options: ["The exposed parts", "The unexposed parts", "Both", "Neither"], answer: 0, explanation: "Light makes a positive resist soluble in developer, so exposed areas wash away." },
      { id: "q3", kind: "true-false", prompt: "Using a shorter wavelength of light allows smaller features to be printed.", answer: true, explanation: "Resolution is proportional to wavelength divided by numerical aperture." },
    ]),
  },
  {
    id: "etching",
    n: 7,
    title: "Etching",
    short: "Etching",
    steps: ["etch-oxide", "strip"],
    purpose: "Remove material where the resist has openings, transferring the pattern into the film underneath, then strip the resist.",
    beginner: "Wherever the photoresist stencil has gaps, a gas plasma or a liquid eats away the layer below. The resist itself is then removed, leaving the pattern cut into the wafer's film.",
    engineering: "Plasma (dry) etching uses ions and reactive radicals to remove material directionally, giving vertical sidewalls; wet etching is isotropic and undercuts the mask. Selectivity to the mask and the layer below, and the endpoint, are key. Resist is stripped by oxygen plasma and wet cleans.",
    materials: ["Fluorine- and chlorine-based etch gases, or wet acids such as hydrofluoric acid for oxide", "Oxygen plasma for resist stripping"],
    equipment: ["Plasma etch chambers (reactive ion etching)", "Wet benches", "Asher (resist strip)"],
    variation: "Each film needs its own chemistry, and advanced flows use atomic-layer etching for very precise control. The exact gases and settings are tuned per tool and per layer and are usually not published.",
    quiz: quiz("etching", "Etching", [
      { id: "q1", kind: "mcq", prompt: "Why is plasma etching used for fine patterns instead of wet etching?", options: ["It is cheaper", "It etches directionally, giving vertical sidewalls", "It needs no mask", "It adds material"], answer: 1, explanation: "Ions accelerated toward the wafer etch mostly downward, so the pattern keeps its width; wet etching spreads sideways." },
      { id: "q2", kind: "true-false", prompt: "Selectivity means the etch removes the target film much faster than the mask and the layer below.", answer: true, explanation: "High selectivity lets the etch finish without eating through the resist or the film underneath." },
      { id: "q3", kind: "mcq", prompt: "What happens to the photoresist after the etch?", options: ["It stays in the chip", "It is stripped away", "It becomes the gate", "It is polished into wiring"], answer: 1, explanation: "Resist is only a temporary mask and is removed by plasma ashing and cleaning." },
    ]),
  },
  {
    id: "deposition",
    n: 8,
    title: "Deposition",
    short: "Deposition",
    steps: ["gate-dielectric", "poly", "gate-pattern", "spacer-film", "spacer-etch"],
    purpose: "Add thin films of new material on top of the wafer: here the gate dielectric, the gate electrode and the spacers beside it.",
    beginner: "Many chip layers are not grown from the silicon but laid down on top from gases. Here a very thin insulator, a silicon gate layer and a nitride film are deposited, and the gate and its side spacers are shaped from them.",
    engineering: "Atomic layer deposition builds films one atomic layer per cycle for ultra-thin high-k dielectrics; low-pressure CVD gives conformal polysilicon and nitride; anisotropic etch-back of a conformal film leaves sidewall spacers. PVD (sputtering) is used mainly for metals.",
    materials: ["Hafnium oxide (high-k) from metal-organic precursors and water or ozone", "Polysilicon from silane", "Silicon nitride from dichlorosilane and ammonia"],
    equipment: ["ALD reactors", "LPCVD furnaces", "PECVD chambers", "PVD sputter tools"],
    variation: "Modern high-k processes usually replace the polysilicon gate with metal later (replacement metal gate). Precursors, temperatures and thicknesses vary by product and are rarely published.",
    quiz: quiz("deposition", "Deposition", [
      { id: "q1", kind: "mcq", prompt: "Which method gives the most precise control of a film a few atoms thick?", options: ["Sputtering", "Atomic layer deposition", "Spin coating", "Electroplating"], answer: 1, explanation: "ALD adds one self-limiting atomic layer per cycle, so thickness is set by counting cycles." },
      { id: "q2", kind: "true-false", prompt: "Deposition adds material on top of the wafer, unlike thermal oxidation, which converts the silicon itself.", answer: true, explanation: "Deposited films come from gases or targets; thermal oxide grows by consuming silicon." },
      { id: "q3", kind: "mcq", prompt: "How are the spacers beside the gate formed?", options: ["By implanting nitrogen", "By depositing a conformal film and etching it back", "By polishing", "By oxidising the gate"], answer: 1, explanation: "A conformal nitride covers the gate; a directional etch removes it from flat areas and leaves it on the sidewalls." },
    ]),
  },
  {
    id: "ion-implantation",
    n: 9,
    title: "Ion implantation",
    short: "Implant",
    steps: ["sd-implant"],
    purpose: "Fire dopant ions into the silicon to make the source and drain, only where the gate and spacers do not block them.",
    beginner: "Dopant atoms are turned into ions, sped up in an electric field and shot into the wafer like tiny bullets. They stop just below the surface. The gate acts as a shield, so the doped regions line up exactly with its edges.",
    engineering: "The ion energy sets the projected range and the dose (ions per cm²) sets the concentration; the as-implanted profile is roughly Gaussian. The gate and spacers self-align the source and drain. Implantation damages the crystal, which the next anneal repairs.",
    materials: ["Dopant source gases or solids (arsenic, phosphorus, boron compounds)", "Resist or hard masks to block regions"],
    equipment: ["Ion implanter: ion source, mass-analysing magnet, accelerator, beam scanning, wafer end station"],
    variation: "A real flow has many implants (wells, threshold adjust, extensions, halos, source and drain) with different species, energies and doses, chosen per device and fab.",
    quiz: quiz("ion-implantation", "Ion implantation", [
      { id: "q1", kind: "mcq", prompt: "What mainly sets how deep implanted ions go?", options: ["The dose", "The ion energy", "The wafer diameter", "The resist colour"], answer: 1, explanation: "Higher energy ions travel further before stopping; the dose sets how many there are." },
      { id: "q2", kind: "true-false", prompt: "The gate stops ions from reaching the channel, so the source and drain line up with it.", answer: true, explanation: "This is called self-alignment: the gate itself is the mask." },
      { id: "q3", kind: "mcq", prompt: "Why is an anneal needed after implantation?", options: ["To remove the resist", "To repair crystal damage and activate the dopants", "To add more dopant", "To polish the surface"], answer: 1, explanation: "Implanted ions knock silicon atoms out of place and do not yet sit on lattice sites; heating fixes both." },
    ]),
  },
  {
    id: "doping",
    n: 10,
    title: "Doping",
    short: "Doping",
    steps: ["anneal"],
    purpose: "Activate the implanted dopants so they give the silicon free electrons or holes, and repair the crystal, while letting them spread as little as possible.",
    beginner: "Doping means adding a tiny amount of another element to silicon so it conducts. After the dopant ions are implanted, a quick, very hot heat treatment puts them into the crystal where they release free charge carriers.",
    engineering: "Dopants become electrically active when they sit on substitutional lattice sites. Rapid thermal or millisecond anneals activate them and repair damage; diffusion during the anneal broadens the profile, roughly with √(D·t). n-type dopants (P, As) donate electrons, p-type (B) accept them.",
    materials: ["Implanted dopants: arsenic, phosphorus or boron", "Inert or nitrogen ambient"],
    equipment: ["Rapid thermal processing (RTP) chambers", "Spike, flash or laser anneal tools", "Diffusion furnaces"],
    variation: "Older processes doped silicon by diffusion from gas or glass sources in furnaces; most modern devices use implantation then very short anneals. Some layers are doped as they are deposited (in-situ doped epitaxy).",
    quiz: quiz("doping", "Doping", [
      { id: "q1", kind: "mcq", prompt: "Which dopant makes silicon n-type?", options: ["Boron", "Phosphorus", "Oxygen", "Nitrogen"], answer: 1, explanation: "Phosphorus has one more valence electron than silicon and donates it, giving n-type silicon." },
      { id: "q2", kind: "true-false", prompt: "Longer, hotter anneals make dopants spread further.", answer: true, explanation: "Diffusion length grows with temperature and time, which is why modern anneals are very short." },
      { id: "q3", kind: "mcq", prompt: "When is a dopant atom electrically active?", options: ["When it sits on a silicon lattice site", "Anywhere in the wafer", "Only in the oxide", "Only at the surface"], answer: 0, explanation: "On a substitutional site it bonds like silicon and frees an electron or hole." },
    ]),
  },
  {
    id: "cmp",
    n: 11,
    title: "Chemical mechanical planarization",
    short: "CMP",
    steps: ["ild", "planarize"],
    purpose: "Make the wafer flat again after films have built up over the bumps below, so the next layer can be patterned in focus.",
    beginner: "After the transistors are covered with an insulating layer, the surface is bumpy. A spinning pad with a special slurry polishes the high spots away until the whole wafer is flat.",
    engineering: "CMP combines chemical softening by the slurry with mechanical abrasion by the pad and particles. Removal rate follows Preston's law (pressure × velocity), so high points polish fastest. Dishing, erosion and within-wafer uniformity are controlled with pattern-density rules and endpoint detection.",
    materials: ["Deposited oxide (pre-metal dielectric)", "Slurry: abrasive particles such as silica or ceria in a chemical solution", "Polishing pad (polyurethane)"],
    equipment: ["CMP polisher with platens, pads, carrier heads and pad conditioners", "Post-CMP cleaners", "Thickness metrology"],
    variation: "CMP is used many times in a flow: for trench isolation, the pre-metal dielectric, tungsten plugs and every copper level, each with its own slurry and pad.",
    quiz: quiz("cmp", "Chemical mechanical planarization", [
      { id: "q1", kind: "mcq", prompt: "What does CMP do?", options: ["Adds a new film", "Flattens the surface by polishing with a pad and slurry", "Implants dopants", "Exposes the resist"], answer: 1, explanation: "CMP removes material, high points first, until the surface is flat." },
      { id: "q2", kind: "true-false", prompt: "A flat surface matters because lithography needs the wafer within the lens's depth of focus.", answer: true, explanation: "Fine features print in focus only over a very small height range." },
      { id: "q3", kind: "mcq", prompt: "Why do high spots polish fastest?", options: ["They are softer", "The pad presses hardest on them", "They contain more dopant", "They are hotter"], answer: 1, explanation: "Removal rate rises with local pressure, and the pad presses hardest on raised features." },
    ]),
  },
  {
    id: "metallization",
    n: 12,
    title: "Metallization",
    short: "Metal",
    steps: ["contacts", "tungsten", "w-cmp", "m1-trench", "m1-plate", "m1-cmp", "via-m2"],
    purpose: "Connect the transistors: tungsten contacts down to the silicon, then copper wires and vias stacked in insulated levels above.",
    beginner: "Holes are opened down to each transistor and filled with tungsten. Above them, trenches are cut into an insulator and filled with copper to make the wires, and the extra metal is polished off. Levels of wires are stacked and joined by vias.",
    engineering: "Contacts: etch through the pre-metal dielectric, deposit a Ti/TiN liner, fill with CVD tungsten and polish back. Copper uses the damascene process: etch trenches (and vias) in low-k dielectric, deposit a TaN/Ta barrier and copper seed, electroplate copper and remove the excess by CMP.",
    materials: ["Tungsten (from WF₆)", "Titanium and titanium nitride liners", "Copper with tantalum nitride and tantalum barriers", "Low-k inter-metal dielectric"],
    equipment: ["Plasma etchers", "PVD and CVD metal tools", "Copper electroplating cells", "CMP polishers"],
    variation: "Real chips have from a few to more than a dozen metal levels, often built with dual damascene (via and trench filled together). Aluminium is still used in many mature and power processes, and newer nodes add other metals such as cobalt or ruthenium in the smallest wires.",
    quiz: quiz("metallization", "Metallization", [
      { id: "q1", kind: "mcq", prompt: "In the damascene process, how is the copper wire shaped?", options: ["By etching a copper film", "By filling trenches in an insulator and polishing off the excess", "By printing copper ink", "By implanting copper ions"], answer: 1, explanation: "Copper is hard to etch, so trenches are cut in the dielectric, filled and polished flat." },
      { id: "q2", kind: "true-false", prompt: "A barrier layer is needed under copper to stop it diffusing into the insulator and silicon.", answer: true, explanation: "Copper diffuses easily and would ruin transistors; TaN/Ta barriers contain it." },
      { id: "q3", kind: "mcq", prompt: "What connects one metal level to the next?", options: ["Vias", "Spacers", "Wells", "Scribe lines"], answer: 0, explanation: "Vias are small metal-filled holes between wiring levels." },
    ]),
  },
  {
    id: "inspection",
    n: 13,
    title: "Inspection",
    short: "Inspection",
    steps: ["inspect", "review"],
    purpose: "Find and classify defects on the wafer so problems can be traced to a tool or step and fixed early.",
    beginner: "Between steps, machines scan the wafer with light or electron beams and mark every particle, scratch or pattern fault. Some of these spots are then looked at up close and sorted by type.",
    engineering: "Optical brightfield and darkfield tools scan the whole wafer and compare dies to find anomalies; electron-beam review images selected sites and classifies them. Defect density and its trend feed statistical process control and yield models.",
    materials: ["Patterned wafers (inspection does not change them)"],
    equipment: ["Optical defect inspection tools", "SEM defect review", "Film thickness, overlay and CD metrology"],
    variation: "Fabs sample a different number of wafers and layers depending on maturity and risk. Inspection recipes and sensitivity are tuned per layer.",
    quiz: quiz("inspection", "Inspection", [
      { id: "q1", kind: "mcq", prompt: "Why are defects classified, not just counted?", options: ["To price the wafer", "To trace each type back to the step or tool that caused it", "To make the wafer lighter", "Classification removes the defect"], answer: 1, explanation: "Different defect types point to different causes, which is how engineers fix yield problems." },
      { id: "q2", kind: "true-false", prompt: "Inspection changes the wafer.", answer: false, explanation: "Inspection only measures; the wafer moves on unchanged." },
      { id: "q3", kind: "mcq", prompt: "Which tool takes close-up images of individual defects?", options: ["Ion implanter", "Scanning electron microscope review tool", "CMP polisher", "Oxidation furnace"], answer: 1, explanation: "SEM review images selected defect sites at high magnification." },
    ]),
  },
  {
    id: "wafer-testing",
    n: 14,
    title: "Wafer testing",
    short: "Testing",
    steps: ["probe", "bins"],
    purpose: "Test every die electrically while it is still on the wafer and sort the good ones from the bad before packaging.",
    beginner: "Tiny needles on a probe card touch the pads of each chip on the wafer and run electrical tests. Every die is given a result, and a wafer map shows which ones passed.",
    engineering: "Wafer sort uses an automatic test equipment system with a prober and probe card to run parametric and functional tests on each die. Results go into bins and a wafer map; yield is the fraction of good dies, often modelled from defect density and die area.",
    materials: ["Finished wafers", "Probe cards with needles or MEMS probes"],
    equipment: ["Wafer prober", "Automatic test equipment (ATE)", "Probe cards"],
    variation: "Test coverage, temperatures and binning differ by product. Many chips are tested again after packaging (final test), and some get burn-in.",
    quiz: quiz("wafer-testing", "Wafer testing", [
      { id: "q1", kind: "mcq", prompt: "What touches each die during wafer testing?", options: ["A polishing pad", "The probe card's needles", "An ion beam", "A photomask"], answer: 1, explanation: "Probe needles contact the die's pads to apply signals and measure results." },
      { id: "q2", kind: "true-false", prompt: "Larger dies usually give lower yield at the same defect density.", answer: true, explanation: "A bigger die is more likely to contain at least one killer defect." },
      { id: "q3", kind: "mcq", prompt: "Why test dies before packaging?", options: ["Packaging is free", "To avoid paying to package dies that do not work", "Dies cannot be tested later", "To polish them"], answer: 1, explanation: "Sorting at wafer level saves the cost of packaging bad dies." },
    ]),
  },
];

export const fabModule = (id: string) => FAB_MODULES.find((m) => m.id === id);
export const fabModuleHref = (id: string) => `/labs/manufacturing/${id}/`;

/** Photolithography lab: things to inspect, each with the flow step and 3D part that shows it. */
export const LITHO_TARGETS = [
  { id: "wafer", label: "Wafer", step: "coat", component: "p-substrate", text: "The silicon wafer with its oxide layer, ready to be patterned." },
  { id: "photoresist", label: "Photoresist", step: "coat", component: "photoresist", text: "A light-sensitive film about a micrometre thick, spun on evenly across the wafer." },
  { id: "mask", label: "Mask / reticle", step: "align", component: "photomask", text: "The reticle carries the pattern in chrome on quartz. It is aligned to the patterns already on the wafer." },
  { id: "exposure", label: "Exposure", step: "expose", component: "exposed-resist", text: "Light passes through the clear areas of the mask and changes the resist below them." },
  { id: "pattern", label: "Developed pattern", step: "develop", component: "photoresist", text: "The developer washes away the exposed resist, leaving the mask pattern as openings in the film." },
] as const;
