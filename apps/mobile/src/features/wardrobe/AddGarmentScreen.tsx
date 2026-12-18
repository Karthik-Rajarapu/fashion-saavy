import { useRouter } from 'expo-router';
import { ApiError, errorMessage } from '../../api/client';
import { useCreateGarment, useGarmentSuggestions, useSuggestionsAvailability, useUploadOnce } from '../../api/garments';
import { AppText } from '../../ui/AppText';
import { Screen } from '../../ui/Screen';
import { EMPTY_GARMENT_FORM, GarmentForm } from './GarmentForm';

/** The server's message for "unavailable" and "too many requests" is written for the user; anything else isn't specific. */
function suggestionError(error: unknown): string {
  if (error instanceof ApiError && (error.code === 'unavailable' || error.code === 'rate_limited')) return error.message;
  return "Couldn't suggest details right now. You can fill them in yourself.";
}

export function AddGarmentScreen() {
  const router = useRouter();
  // Suggestions and Save share one upload of the photo.
  const upload = useUploadOnce();
  const create = useCreateGarment(upload);
  const suggest = useGarmentSuggestions(upload);
  // Offered only when the server has AI on and has said who processes the photo; otherwise the form is manual.
  const availability = useSuggestionsAvailability().data;
  const processor = availability?.available ? availability.processor : null;

  return (
    <Screen topInset={false}>
      <AppText variant="title">One photo, then the details.</AppText>
      <AppText tone="muted">What you save here is what the Stylist will use. You can edit it any time.</AppText>
      <GarmentForm
        initialValues={EMPTY_GARMENT_FORM}
        suggestions={
          processor
            ? {
                processor,
                request: (photo) => suggest.mutateAsync(photo).catch(() => null),
                pending: suggest.isPending,
                error: suggest.isError ? suggestionError(suggest.error) : null,
                reset: suggest.reset,
              }
            : undefined
        }
        requirePhoto
        submitLabel="Save to wardrobe"
        submitting={create.isPending}
        error={create.isError ? errorMessage(create.error) : null}
        onCancel={() => router.back()}
        // Saving the form is the user's review of the tags, so they count as confirmed.
        onSubmit={({ photo, type, name, fitNote, ...rest }) => {
          if (!photo) return;
          create.mutate(
            {
              photo,
              draft: { ...rest, ...(type && { type }), ...(name && { name }), ...(fitNote && { fitNote }), tagsConfirmed: true },
            },
            { onSuccess: () => router.dismissTo('/wardrobe') },
          );
        }}
      />
    </Screen>
  );
}
