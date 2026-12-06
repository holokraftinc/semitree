/**
 * Index of the learning content. To add a lesson or quiz: put its JSON file in
 * lessons/ or quizzes/ and add one import line here (a test checks none is missing).
 */
import lAnatomyOfAWafer from "./lessons/anatomy-of-a-wafer.json";
import lBooleanAlgebra from "./lessons/boolean-algebra.json";
import lChipBusinessModels from "./lessons/chip-business-models.json";
import lCombinationalCircuits from "./lessons/combinational-circuits.json";
import lDigitalElectronics from "./lessons/digital-electronics.json";
import lFinfet from "./lessons/finfet.json";
import lFlipFlops from "./lessons/flip-flops.json";
import lGateAllAround from "./lessons/gate-all-around.json";
import lHowAProcessorRunsAnInstruction from "./lessons/how-a-processor-runs-an-instruction.json";
import lIndiaAtmpOsat from "./lessons/india-atmp-osat.json";
import lIndiaChipDesign from "./lessons/india-chip-design.json";
import lIndiaEquipmentAndSkills from "./lessons/india-equipment-and-skills.json";
import lIndiaFabsAndMaterials from "./lessons/india-fabs-and-materials.json";
import lIndiaSemiconductorMission from "./lessons/india-semiconductor-mission.json";
import lInsideAChip from "./lessons/inside-a-chip.json";
import lLogicGatesFromTransistors from "./lessons/logic-gates-from-transistors.json";
import lMemoryWall from "./lessons/memory-wall.json";
import lSemiconductorMaterialsCompared from "./lessons/semiconductor-materials-compared.json";
import lSemiconductorValueChain from "./lessons/semiconductor-value-chain.json";
import lSequentialCircuits from "./lessons/sequential-circuits.json";
import lTransistorAsASwitch from "./lessons/transistor-as-a-switch.json";
import lVerilogIntroduction from "./lessons/verilog-introduction.json";
import lWhatMakesAnAiChip from "./lessons/what-makes-an-ai-chip.json";
import qAiChipsSample from "./quizzes/ai-chips-sample.json";
import qChipArchitectureSample from "./quizzes/chip-architecture-sample.json";
import qChipCalculations from "./quizzes/chip-calculations.json";
import qFundamentalsSample from "./quizzes/fundamentals-sample.json";
import qIndiaSample from "./quizzes/india-sample.json";
import qLogicOutputs from "./quizzes/logic-outputs.json";
import qManufacturingSample from "./quizzes/manufacturing-sample.json";
import qMatchParts from "./quizzes/match-parts.json";
import qMaterialsSample from "./quizzes/materials-sample.json";
import qPackagingSample from "./quizzes/packaging-sample.json";
import qSupplyChainSample from "./quizzes/supply-chain-sample.json";
import qTestingSample from "./quizzes/testing-sample.json";
import qTransistor3d from "./quizzes/transistor-3d.json";
import qTransistorsSample from "./quizzes/transistors-sample.json";
import qVlsiDesignSample from "./quizzes/vlsi-design-sample.json";
import qVlsiModuleEnd from "./quizzes/vlsi-module-end.json";
import categories from "./categories.json";
import glossary from "./glossary.json";
import references from "./references.json";
import lessonExtras from "./lesson-extras.json";

export const LESSON_FILES: unknown[] = [lAnatomyOfAWafer, lBooleanAlgebra, lChipBusinessModels, lCombinationalCircuits, lDigitalElectronics, lFinfet, lFlipFlops, lGateAllAround, lHowAProcessorRunsAnInstruction, lIndiaAtmpOsat, lIndiaChipDesign, lIndiaEquipmentAndSkills, lIndiaFabsAndMaterials, lIndiaSemiconductorMission, lInsideAChip, lLogicGatesFromTransistors, lMemoryWall, lSemiconductorMaterialsCompared, lSemiconductorValueChain, lSequentialCircuits, lTransistorAsASwitch, lVerilogIntroduction, lWhatMakesAnAiChip];
export const QUIZ_FILES: unknown[] = [qAiChipsSample, qChipArchitectureSample, qChipCalculations, qFundamentalsSample, qIndiaSample, qLogicOutputs, qManufacturingSample, qMatchParts, qMaterialsSample, qPackagingSample, qSupplyChainSample, qTestingSample, qTransistor3d, qTransistorsSample, qVlsiDesignSample, qVlsiModuleEnd];
export const CATEGORY_FILE: unknown = categories;
export const GLOSSARY_FILE: unknown = glossary;
export const REFERENCE_FILE: unknown = references;
export const EXTRAS_FILE: unknown = lessonExtras;
