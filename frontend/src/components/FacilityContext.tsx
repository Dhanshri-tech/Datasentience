import { createContext, useContext, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { apiGet } from "@/lib/api";
import type { Facility, Me, Meta } from "@/lib/types";

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => apiGet<Me>("/me"), staleTime: 60_000 });
export const useMeta = () => useQuery({ queryKey: ["meta"], queryFn: () => apiGet<Meta>("/meta"), staleTime: Infinity });
export const useFacilities = () => useQuery({ queryKey: ["facilities"], queryFn: () => apiGet<Facility[]>("/facilities"), staleTime: 60_000 });

interface FacilityCtx { facilityId: string; setFacilityId: (id: string) => void; facilities: Facility[]; current?: Facility }
const Ctx = createContext<FacilityCtx>({ facilityId: "", setFacilityId: () => {}, facilities: [] });

export function FacilityProvider({ children }: { children: React.ReactNode }) {
  const { data: facilities = [] } = useFacilities();
  const [facilityId, setId] = useState<string>(() => localStorage.getItem("ds-facility") ?? "");
  useEffect(() => {
    if (facilities.length && !facilities.some((f) => f.id === facilityId)) setId(facilities[0].id);
  }, [facilities, facilityId]);
  const setFacilityId = (id: string) => {
    localStorage.setItem("ds-facility", id);
    setId(id);
  };
  return (
    <Ctx.Provider value={{ facilityId, setFacilityId, facilities, current: facilities.find((f) => f.id === facilityId) }}>
      {children}
    </Ctx.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export const useFacility = () => useContext(Ctx);
