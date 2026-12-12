import type { ObservationsObservationId as public_ObservationsObservationId } from '../public/Observations.ts';
import type { PlacesPlaceId as public_PlacesPlaceId } from '../public/Places.ts';
import type { SubprojectsSubprojectId as public_SubprojectsSubprojectId } from '../public/Subprojects.ts';

/** Represents the view ps_validation.records */
export default interface Records {
  table_name: string;

  row_id: public_ObservationsObservationId;

  place_id: public_PlacesPlaceId | null;

  subproject_id: public_SubprojectsSubprojectId | null;

  validation_state: string | null;
}