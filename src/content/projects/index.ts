/**
 * Index of the project templates. To add a project: put its JSON file in this folder and add one
 * import line and one list entry here (a test checks none is missing). Projects are data, not code.
 */
import pAlu4bit from "./alu-4bit.json";
import pCacheArchitecture from "./cache-architecture.json";
import pChipsPerWafer from "./chips-per-wafer.json";
import pFinfetVsGaa from "./finfet-vs-gaa.json";
import pFsm from "./fsm.json";
import pFullAdder from "./full-adder.json";
import pHalfAdder from "./half-adder.json";
import pLogicGate from "./logic-gate.json";
import pManufacturingFlow from "./manufacturing-flow.json";
import pMultiplexer from "./multiplexer.json";
import pOpenAPackage from "./open-a-package.json";
import pProcessorDatapath from "./processor-datapath.json";
import pRegister from "./register.json";
import pRtlModule from "./rtl-module.json";
import pSimpleCounter from "./simple-counter.json";
import pSramCell from "./sram-cell.json";
import pTakeAChipApart from "./take-a-chip-apart.json";
import pTransistorSwitch from "./transistor-switch.json";

export const PROJECT_FILES: unknown[] = [pAlu4bit, pCacheArchitecture, pChipsPerWafer, pFinfetVsGaa, pFsm, pFullAdder, pHalfAdder, pLogicGate, pManufacturingFlow, pMultiplexer, pOpenAPackage, pProcessorDatapath, pRegister, pRtlModule, pSimpleCounter, pSramCell, pTakeAChipApart, pTransistorSwitch];
