import { useCallback, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CreateGarmentRequestSchema,
  GarmentSchema,
  GarmentSuggestionsAvailabilitySchema,
  GarmentSuggestionsResponseSchema,
  ImageUploadTicketSchema,
  ListGarmentsResponseSchema,
  UpdateGarmentRequestSchema,
  type CreateGarmentRequest,
  type Garment,
  type GarmentSuggestionsResponse,
  type UpdateGarmentRequest,
} from '@fashion-saavy/contracts';
import type { PickedPhoto } from '../platform/photos';
import { ApiError, apiRequest, send } from './client';

export const garmentKeys = {
  all: ['garments'] as const,
};

export function listGarments(): Promise<Garment[]> {
  return apiRequest('/v1/garments', { schema: ListGarmentsResponseSchema }).then((res) => res.garments);
}

export function getGarment(id: string): Promise<Garment> {
  return apiRequest(`/v1/garments/${encodeURIComponent(id)}`, { schema: GarmentSchema });
}

/** Requests an upload ticket and sends the photo to it. Returns the image id to attach to a garment. */
export async function uploadPhoto(photo: PickedPhoto): Promise<string> {
  const ticket = await apiRequest('/v1/garment-images', { method: 'POST', schema: ImageUploadTicketSchema });
  if (!ticket.acceptedTypes.includes(photo.mimeType)) {
    throw new ApiError(415, 'unsupported_media_type', "This photo format isn't supported. Try a different photo.");
  }
  // The server rejects it too, but it may close the connection mid-upload, which reads as a network failure.
  if (photo.fileSize !== undefined && photo.fileSize > ticket.maxBytes) {
    throw new ApiError(413, 'payload_too_large', `This photo is larger than ${Math.floor(ticket.maxBytes / 1024 / 1024)} MB. Try a different photo.`);
  }

  const form = new FormData();
  for (const [name, value] of Object.entries(ticket.fields)) form.append(name, value);
  // React Native's FormData streams a local file from { uri, name, type }.
  form.append(ticket.fileField, { uri: photo.uri, name: 'garment.jpg', type: photo.mimeType } as unknown as Blob);
  await send(ticket.url, { method: 'POST', body: form });
  return ticket.imageId;
}

/** Uploads a photo, returning its image id. */
export type PhotoUploader = (photo: PickedPhoto) => Promise<string>;

/**
 * An uploader that sends each picked photo at most once, so asking for suggestions and then saving (or tapping
 * twice) doesn't store the same photo twice. A failed upload is forgotten, so the next attempt retries it.
 */
export function useUploadOnce(): PhotoUploader {
  const current = useRef<{ uri: string; imageId: Promise<string> } | null>(null);
  return useCallback((photo: PickedPhoto) => {
    if (current.current?.uri !== photo.uri) {
      const imageId = uploadPhoto(photo);
      const entry = { uri: photo.uri, imageId };
      current.current = entry;
      imageId.catch(() => {
        if (current.current === entry) current.current = null;
      });
    }
    return current.current!.imageId;
  }, []);
}

/** Bounded above the server's own AI timeout, so the phone never waits indefinitely. */
const SUGGESTIONS_TIMEOUT_MS = 40_000;

export function requestSuggestions(imageId: string): Promise<GarmentSuggestionsResponse> {
  return apiRequest(`/v1/garment-images/${encodeURIComponent(imageId)}/suggestions`, {
    method: 'POST',
    schema: GarmentSuggestionsResponseSchema,
    timeoutMs: SUGGESTIONS_TIMEOUT_MS,
  });
}

/** Whether the server offers suggestions, and which company would process the photo. */
export function useSuggestionsAvailability() {
  return useQuery({
    queryKey: ['garment-suggestions', 'availability'],
    queryFn: () => apiRequest('/v1/garment-suggestions/availability', { schema: GarmentSuggestionsAvailabilitySchema }),
    staleTime: 5 * 60 * 1000,
  });
}

/** AI suggestions for a picked photo, uploading it first if needed. Nothing is saved to the wardrobe. */
export function useGarmentSuggestions(upload: PhotoUploader) {
  return useMutation({
    mutationFn: async (photo: PickedPhoto) => requestSuggestions(await upload(photo)),
  });
}

export function useGarments() {
  return useQuery({ queryKey: garmentKeys.all, queryFn: listGarments });
}

export function useGarment(id: string) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: [...garmentKeys.all, id],
    queryFn: () => getGarment(id),
    // Show the list's copy instantly when we have it; the detail request refreshes it.
    initialData: () => queryClient.getQueryData<Garment[]>(garmentKeys.all)?.find((g) => g.id === id),
  });
}

export function useCreateGarment(upload: PhotoUploader = uploadPhoto) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ draft, photo }: { draft: Omit<CreateGarmentRequest, 'imageId'>; photo: PickedPhoto }) => {
      const imageId = await upload(photo);
      const body = CreateGarmentRequestSchema.parse({ ...draft, imageId });
      return apiRequest('/v1/garments', { method: 'POST', body, schema: GarmentSchema });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: garmentKeys.all }),
  });
}

export function useUpdateGarment(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ patch, photo }: { patch: UpdateGarmentRequest; photo: PickedPhoto | null }) => {
      const imageId = photo ? await uploadPhoto(photo) : undefined;
      const body = UpdateGarmentRequestSchema.parse(imageId ? { ...patch, imageId } : patch);
      return apiRequest(`/v1/garments/${encodeURIComponent(id)}`, { method: 'PATCH', body, schema: GarmentSchema });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: garmentKeys.all }),
  });
}

export function useDeleteGarment(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest(`/v1/garments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: [...garmentKeys.all, id] });
      return queryClient.invalidateQueries({ queryKey: garmentKeys.all });
    },
  });
}
