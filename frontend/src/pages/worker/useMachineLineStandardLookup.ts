import { useCallback, useLayoutEffect, useRef } from "react";
import { resolveProductStandard } from "../../services/masterDataService";
import { getCachedResolvedProductStandard } from "../../services/productStandardRequestCache";
import { getApiError } from "../../utils/apiError";
import type { MachineLineState } from "./processPageConfig";

type Params = {
    processCode: string;
    processId: number;
    workDate: string;
    updateMachineLine: (index: number, patch: Partial<MachineLineState>) => void;
};

/**
 * Resolve standards for each machine row independently. The request sequence
 * prevents older responses from overwriting a newer selection on the same row.
 */
export function useMachineLineStandardLookup({
    processCode,
    processId,
    workDate,
    updateMachineLine,
}: Params) {
    const requestSequences = useRef<Record<number, number>>({});
    const contextGeneration = useRef(0);
    useLayoutEffect(() => {
        contextGeneration.current += 1;
        return () => { contextGeneration.current += 1; };
    }, [processCode, processId, workDate]);

    const refreshMachineLineStandard = useCallback(async (
        index: number,
        machineCode: string,
        productCode: string,
    ) => {
        const normalizedMachine = machineCode.trim();
        const normalizedProduct = productCode.trim();
        const requestSeq = (requestSequences.current[index] || 0) + 1;
        requestSequences.current[index] = requestSeq;
        const generation = contextGeneration.current;
        const isCurrentRequest = () => contextGeneration.current === generation && requestSequences.current[index] === requestSeq;

        // MÀI, ĐO and CÁN can resolve a default product standard without a machine.
        if (!normalizedProduct || (!normalizedMachine && !["MAI", "DO", "CAN"].includes(processCode))) {
            updateMachineLine(index, {
                standardOutputPerHour: 0,
                standardTimeSeconds: null,
                standardSource: null,
                standardLoading: false,
                standardError: "",
            });
            return;
        }

        updateMachineLine(index, { ...(processCode === "GC" ? { standardOutputPerHour: 0, standardTimeSeconds: null, standardSource: null } : {}), standardLoading: true, standardError: "" });
        try {
            const resolved = await getCachedResolvedProductStandard(
                processId,
                normalizedMachine,
                normalizedProduct,
                () => resolveProductStandard(
                    processId,
                    normalizedMachine,
                    normalizedProduct,
                    workDate,
                ),
                workDate,
            );
            if (!isCurrentRequest()) return;
            const output = Number(resolved.resolved_output_per_hour || 0);
            updateMachineLine(index, {
                standardOutputPerHour: Number.isFinite(output) ? output : 0,
                standardTimeSeconds: resolved.standard_time_seconds,
                standardSource: resolved.standard_source,
                standardLoading: false,
                standardError: output > 0 ? "" : "Định mức bằng 0",
            });
        } catch (error) {
            if (!isCurrentRequest()) return;
            updateMachineLine(index, {
                standardOutputPerHour: 0,
                standardTimeSeconds: null,
                standardSource: null,
                standardLoading: false,
                standardError: getApiError(error, "Không lấy được định mức").message,
            });
        }
    }, [processCode, processId, workDate, updateMachineLine]);

    const invalidateMachineLineStandardRequests = useCallback((fromIndex?: number) => {
        if (fromIndex === undefined) {
            contextGeneration.current += 1;
            return;
        }
        // Invalidate removed rows without cancelling requests for retained rows.
        // Keep sequence tombstones so a re-added index cannot accept an old response.
        for (const key of Object.keys(requestSequences.current)) {
            const index = Number(key);
            if (index >= fromIndex) requestSequences.current[index] += 1;
        }
    }, []);

    return { refreshMachineLineStandard, invalidateMachineLineStandardRequests };
}
