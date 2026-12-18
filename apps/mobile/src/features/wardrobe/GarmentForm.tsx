import { useRef, useState } from 'react';
import { Image, Linking, StyleSheet, TextInput, View } from 'react-native';
import {
  FORMALITY_MAX,
  FORMALITY_MIN,
  GARMENT_CATEGORIES,
  GARMENT_COLOURS,
  GARMENT_FABRIC_WEIGHTS,
  GARMENT_FABRICS,
  GARMENT_FITS,
  GARMENT_LENGTHS,
  GARMENT_PATTERNS,
  GARMENT_STYLES,
  GARMENT_TYPES,
  LENGTH_CATEGORIES,
  OCCASIONS,
  isTypeOfCategory,
  type GarmentAttributes,
  type GarmentCategory,
  type GarmentSuggestionsResponse,
  type GarmentType,
  type Occasion,
} from '@fashion-saavy/contracts';
import { pickPhoto, type PickedPhoto } from '../../platform/photos';
import { AppText } from '../../ui/AppText';
import { Button } from '../../ui/Button';
import { Chip } from '../../ui/Chip';
import { Rule } from '../../ui/Rule';
import { colors, fonts, minTouch, radii, space } from '../../ui/tokens';
import {
  CATEGORY_LABELS,
  COLOUR_LABELS,
  FABRIC_LABELS,
  FABRIC_WEIGHT_LABELS,
  FIT_LABELS,
  FORMALITY_LABELS,
  LENGTH_LABELS,
  OCCASION_LABELS,
  PATTERN_LABELS,
  STYLE_LABELS,
  TYPE_LABELS,
} from './wardrobe-state';

/** A single-choice attribute: one of its values, or null when not set. */
type Choice<K extends Exclude<keyof GarmentAttributes, 'occasions'>> = NonNullable<GarmentAttributes[K]> | null;

/** What the user is editing. Text fields stay raw strings until submit; an unset choice is null. */
export type GarmentFormValues = {
  category: GarmentCategory | null;
  type: GarmentType | null;
  name: string;
  style: Choice<'style'>;
  primaryColour: Choice<'primaryColour'>;
  secondaryColour: Choice<'secondaryColour'>;
  pattern: Choice<'pattern'>;
  fit: Choice<'fit'>;
  length: Choice<'length'>;
  fabric: Choice<'fabric'>;
  fabricWeight: Choice<'fabricWeight'>;
  formality: Choice<'formality'>;
  occasions: Occasion[];
  fitNote: string;
};

export const EMPTY_GARMENT_FORM: GarmentFormValues = {
  category: null,
  type: null,
  name: '',
  style: null,
  primaryColour: null,
  secondaryColour: null,
  pattern: null,
  fit: null,
  length: null,
  fabric: null,
  fabricWeight: null,
  formality: null,
  occasions: [],
  fitNote: '',
};

/** The validated result handed to the screen; blank text fields and unset choices become absent or null. */
export type GarmentFormResult = {
  category: GarmentCategory;
  type: GarmentType | null;
  name: string | null;
  attributes: GarmentAttributes;
  fitNote: string | null;
  photo: PickedPhoto | null;
};

/** Fields that AI suggestions can fill. The fit note is the user's alone. */
type SuggestibleField = Exclude<keyof GarmentFormValues, 'fitNote'>;
const SUGGESTIBLE: readonly SuggestibleField[] = [
  'category',
  'type',
  'name',
  'style',
  'primaryColour',
  'secondaryColour',
  'pattern',
  'fit',
  'length',
  'fabric',
  'fabricWeight',
  'formality',
  'occasions',
];

/** The single-choice attributes, in the order they are sent. */
const CHOICE_ATTRIBUTES = [
  'style',
  'primaryColour',
  'secondaryColour',
  'pattern',
  'fit',
  'length',
  'fabric',
  'fabricWeight',
  'formality',
] as const;

const allowsLength = (category: GarmentCategory | null) =>
  category !== null && (LENGTH_CATEGORIES as readonly GarmentCategory[]).includes(category);

/**
 * Drops the values the category doesn't allow: a type from another category, and a length on anything but a top
 * or one-piece. The server rejects both, so the form never sends them.
 */
function fitToCategory(values: GarmentFormValues): GarmentFormValues {
  const next = { ...values };
  if (next.type !== null && (next.category === null || !isTypeOfCategory(next.category, next.type))) next.type = null;
  if (!allowsLength(next.category)) next.length = null;
  return next;
}

const isEmpty = (values: GarmentFormValues, field: SuggestibleField) => {
  const value = values[field];
  return value === null || value === '' || (Array.isArray(value) && value.length === 0);
};
const emptyValue = <K extends SuggestibleField>(field: K): GarmentFormValues[K] => EMPTY_GARMENT_FORM[field];

/** Offered by screens that support AI suggestions (adding a garment). */
export type SuggestionsControl = {
  /** The company that would process the photo, named before anything is sent. */
  processor: string;
  /** Resolves to null when suggestions couldn't be fetched; `error` then says why. */
  request: (photo: PickedPhoto) => Promise<GarmentSuggestionsResponse | null>;
  pending: boolean;
  /** A user-safe message about the last failed request. */
  error: string | null;
  /** Forgets the last request's outcome (used when the photo changes). */
  reset: () => void;
};

/** Shown before any photo is sent, so the user knows where it goes. The server names the processor. */
export const suggestionsDisclosure = (processor: string) =>
  `This sends the photo to ${processor}, the AI service we use, to suggest its type, colour and pattern. Suggestions only fill empty fields, and nothing is saved until you tap Save.`;

function noteFor(response: GarmentSuggestionsResponse, filled: number): string {
  if (response.unsupported === 'shoes') return 'This looks like shoes. Fashion Saavy covers clothing only for now.';
  if (response.unsupported === 'not_clothing') {
    return "We couldn't spot a garment in this photo, so there's nothing to suggest. You can still fill in the details yourself.";
  }
  if (Object.keys(response.suggestions).length === 0) {
    return "We couldn't suggest anything confidently for this photo. Fill in what you know.";
  }
  if (filled === 0) return 'Nothing changed: the details you entered are kept.';
  return 'Suggestions added and marked below. Check them before you save.';
}

type Props = {
  initialValues: GarmentFormValues;
  /** AI suggestions for the picked photo; omitted where they aren't offered. */
  suggestions?: SuggestionsControl;
  /** An already-saved photo (edit mode). */
  existingPhotoUrl?: string | null;
  /** New garments need a photo; edits may keep the existing one. */
  requirePhoto: boolean;
  submitLabel: string;
  submitting: boolean;
  /** A save failure to show (already user-safe). */
  error: string | null;
  onSubmit: (result: GarmentFormResult) => void;
  onCancel: () => void;
};

const blankToNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());

export function GarmentForm({
  initialValues,
  suggestions,
  existingPhotoUrl = null,
  requirePhoto,
  submitLabel,
  submitting,
  error,
  onSubmit,
  onCancel,
}: Props) {
  // Values and which of them are still unreviewed suggestions change together, so they share one state.
  const [form, setForm] = useState<{ values: GarmentFormValues; suggested: SuggestibleField[] }>({
    values: initialValues,
    suggested: [],
  });
  const values = form.values;
  const [photo, setPhoto] = useState<PickedPhoto | null>(null);
  const [photoProblem, setPhotoProblem] = useState<'denied' | 'failed' | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [suggestionNote, setSuggestionNote] = useState<string | null>(null);
  // Refs, because a suggestion may arrive after the user has edited a field or picked another photo.
  const touched = useRef(new Set<keyof GarmentFormValues>());
  const photoUri = useRef<string | null>(null);
  const requesting = useRef(false);

  /**
   * A change by the user: it is theirs from now on, and no suggestion will replace it. A new category also clears a
   * type or length it doesn't allow; those stay open to suggestions.
   */
  const set = <K extends keyof GarmentFormValues>(key: K, value: GarmentFormValues[K]) => {
    touched.current.add(key);
    setForm((current) => {
      const values = fitToCategory({ ...current.values, [key]: value });
      return {
        values,
        suggested: current.suggested.filter((field) => field !== key && !isEmpty(values, field)),
      };
    });
  };
  /** Tapping the selected chip again clears the choice. */
  const toggle = <K extends keyof GarmentFormValues>(key: K, value: GarmentFormValues[K]) =>
    set(key, (values[key] === value ? null : value) as GarmentFormValues[K]);

  const shownPhotoUri = photo?.uri ?? existingPhotoUrl;
  const missingPhoto = requirePhoto && photo === null;
  const missingCategory = values.category === null;
  const isSuggested = (field: SuggestibleField) => form.suggested.includes(field);

  async function choose(source: 'camera' | 'library') {
    setPhotoProblem(null);
    try {
      const result = await pickPhoto(source);
      if (result.kind === 'picked') {
        setPhoto(result.photo);
        photoUri.current = result.photo.uri;
        // Suggestions described the previous photo: clear the ones the user hasn't reviewed.
        setForm((current) => {
          const cleared = { ...current.values };
          for (const field of current.suggested) Object.assign(cleared, { [field]: emptyValue(field) });
          return { values: cleared, suggested: [] };
        });
        setSuggestionNote(null);
        suggestions?.reset();
      }
      if (result.kind === 'denied') setPhotoProblem('denied');
    } catch {
      setPhotoProblem('failed');
    }
  }

  async function suggest() {
    if (!suggestions || !photo || requesting.current) return;
    requesting.current = true;
    setSuggestionNote(null);
    try {
      const response = await suggestions.request(photo);
      if (!response || photoUri.current !== photo.uri) return;
      const offered = response.suggestions;
      /*
       * Fill only fields the user hasn't touched and that are still empty. Their entries always win, so a suggested
       * type or length is kept only if it suits the category the form ends up with, and a second colour only if it
       * differs from the main one.
       */
      const fill = (start: GarmentFormValues) => {
        const next = { ...start };
        const open = SUGGESTIBLE.filter(
          (field) => offered[field] !== undefined && !touched.current.has(field) && isEmpty(start, field),
        );
        for (const field of open) Object.assign(next, { [field]: offered[field] });
        const fitted = fitToCategory(next);
        if (fitted.secondaryColour !== null && fitted.secondaryColour === fitted.primaryColour) {
          fitted.secondaryColour = start.secondaryColour;
        }
        return { values: fitted, applied: open.filter((field) => fitted[field] !== start[field]) };
      };
      const filled = fill(values).applied.length;
      setForm((current) => {
        const { values: next, applied } = fill(current.values);
        return { values: next, suggested: [...new Set([...current.suggested, ...applied])] };
      });
      setSuggestionNote(noteFor(response, filled));
    } finally {
      requesting.current = false;
    }
  }

  function submit() {
    if (missingPhoto || values.category === null) {
      setShowErrors(true);
      return;
    }
    const attributes: GarmentAttributes = {};
    for (const key of CHOICE_ATTRIBUTES) {
      if (values[key] !== null) Object.assign(attributes, { [key]: values[key] });
    }
    if (values.occasions.length > 0) attributes.occasions = values.occasions;
    onSubmit({
      category: values.category,
      type: values.type,
      name: blankToNull(values.name),
      attributes,
      fitNote: blankToNull(values.fitNote),
      photo,
    });
  }

  return (
    <View style={styles.form}>
      <View style={styles.section}>
        <AppText variant="kicker">Photo</AppText>
        {shownPhotoUri ? (
          <Image
            source={{ uri: shownPhotoUri }}
            style={styles.photo}
            resizeMode="cover"
            accessibilityLabel="Garment photo"
            accessibilityIgnoresInvertColors
          />
        ) : (
          <View style={styles.photoPlaceholder}>
            <AppText variant="small" tone="muted">
              One piece, laid flat or hanging, in daylight on a plain background.
            </AppText>
          </View>
        )}
        <View style={styles.row}>
          <Button
            label={shownPhotoUri ? 'Retake' : 'Take a photo'}
            variant="secondary"
            disabled={submitting}
            onPress={() => choose('camera')}
          />
          <Button
            label={shownPhotoUri ? 'Choose another' : 'Choose from library'}
            variant="secondary"
            disabled={submitting}
            onPress={() => choose('library')}
          />
        </View>
        {photoProblem === 'denied' && (
          <View style={styles.notice}>
            <AppText variant="small">
              Camera access is off. Turn it on in Settings, or choose a photo from your library instead.
            </AppText>
            <Button label="Open settings" variant="link" onPress={() => void Linking.openSettings()} />
          </View>
        )}
        {photoProblem === 'failed' && (
          <AppText variant="small">That photo couldn't be opened. Try another one.</AppText>
        )}
        {showErrors && missingPhoto && (
          <AppText variant="small" tone="accent">
            Add a photo of the garment.
          </AppText>
        )}
      </View>

      {suggestions && photo && (
        <View style={styles.notice}>
          <Button
            label={suggestions.pending ? 'Looking at your photo…' : 'Suggest details from photo'}
            variant="secondary"
            disabled={suggestions.pending || submitting}
            onPress={() => void suggest()}
          />
          <AppText variant="small" tone="muted">
            {suggestionsDisclosure(suggestions.processor)}
          </AppText>
          {suggestionNote && (
            <AppText variant="small" accessibilityLiveRegion="polite">
              {suggestionNote}
            </AppText>
          )}
          {suggestions.error && (
            <AppText variant="small" tone="accent" accessibilityLiveRegion="polite">
              {suggestions.error}
            </AppText>
          )}
        </View>
      )}

      <View style={styles.section}>
        <SectionLabel label="Category" variant="kicker" suggested={isSuggested('category')} />
        <View style={styles.chips}>
          {GARMENT_CATEGORIES.map((category) => (
            <Chip
              key={category}
              label={CATEGORY_LABELS[category].singular}
              selected={values.category === category}
              onPress={() => set('category', category)}
            />
          ))}
        </View>
        <AppText variant="small" tone="muted">
          Clothing only for now. Shoes are coming later.
        </AppText>
        {showErrors && missingCategory && (
          <AppText variant="small" tone="accent">
            Choose a category.
          </AppText>
        )}
      </View>

      {values.category !== null && (
        <Choices
          label="Type"
          options={GARMENT_TYPES[values.category]}
          labels={TYPE_LABELS}
          value={values.type}
          suggested={isSuggested('type')}
          onChoose={(v) => toggle('type', v)}
        />
      )}

      <View style={styles.section}>
        <AppText variant="kicker">Details (optional)</AppText>
        <Rule strong />
        <Field
          label="Name"
          suggested={isSuggested('name')}
          value={values.name}
          onChange={(v) => set('name', v)}
          placeholder="e.g. White linen shirt"
          max={80}
        />
        <Choices
          label="Style"
          options={GARMENT_STYLES}
          labels={STYLE_LABELS}
          value={values.style}
          suggested={isSuggested('style')}
          onChoose={(v) => toggle('style', v)}
        />
        <Choices
          label="Main colour"
          options={GARMENT_COLOURS}
          labels={COLOUR_LABELS}
          value={values.primaryColour}
          suggested={isSuggested('primaryColour')}
          onChoose={(v) => toggle('primaryColour', v)}
        />
        <Choices
          label="Second colour"
          hint="Only if a second colour stands out."
          options={GARMENT_COLOURS}
          labels={COLOUR_LABELS}
          // Both colour pickers show the same names, so screen readers hear which one a chip belongs to.
          describe={(name) => `${name}, second colour`}
          value={values.secondaryColour}
          suggested={isSuggested('secondaryColour')}
          onChoose={(v) => toggle('secondaryColour', v)}
        />
        <Choices
          label="Pattern"
          options={GARMENT_PATTERNS}
          labels={PATTERN_LABELS}
          value={values.pattern}
          suggested={isSuggested('pattern')}
          onChoose={(v) => toggle('pattern', v)}
        />
        <Choices
          label="Fit"
          options={GARMENT_FITS}
          labels={FIT_LABELS}
          value={values.fit}
          suggested={isSuggested('fit')}
          onChoose={(v) => toggle('fit', v)}
        />
        {allowsLength(values.category) && (
          <Choices
            label="Length"
            options={GARMENT_LENGTHS}
            labels={LENGTH_LABELS}
            value={values.length}
            suggested={isSuggested('length')}
            onChoose={(v) => toggle('length', v)}
          />
        )}
        <Choices
          label="Fabric"
          options={GARMENT_FABRICS}
          labels={FABRIC_LABELS}
          value={values.fabric}
          suggested={isSuggested('fabric')}
          onChoose={(v) => toggle('fabric', v)}
        />
        <Choices
          label="Fabric weight"
          options={GARMENT_FABRIC_WEIGHTS}
          labels={FABRIC_WEIGHT_LABELS}
          value={values.fabricWeight}
          suggested={isSuggested('fabricWeight')}
          onChoose={(v) => toggle('fabricWeight', v)}
        />
        <Choices
          label="How dressy"
          options={FORMALITY_LEVELS}
          labels={FORMALITY_LABELS}
          value={values.formality}
          suggested={isSuggested('formality')}
          onChoose={(v) => toggle('formality', v)}
        />
      </View>

      <View style={styles.section}>
        <SectionLabel label="Good for" variant="label" suggested={isSuggested('occasions')} />
        <View style={styles.chips}>
          {OCCASIONS.map((occasion) => {
            const selected = values.occasions.includes(occasion);
            return (
              <Chip
                key={occasion}
                label={OCCASION_LABELS[occasion]}
                selected={selected}
                onPress={() =>
                  set('occasions', selected ? values.occasions.filter((o) => o !== occasion) : [...values.occasions, occasion])
                }
              />
            );
          })}
        </View>
      </View>

      <Field
        label="Fit note"
        hint="Leave empty if it fits as expected."
        value={values.fitNote}
        onChange={(v) => set('fitNote', v)}
        placeholder="e.g. Slightly loose at the shoulders"
        max={200}
      />

      {error && (
        <AppText tone="accent" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      )}
      <View style={styles.actions}>
        <Button label={submitting ? 'Saving…' : submitLabel} disabled={submitting} onPress={submit} />
        <Button label="Cancel" variant="secondary" disabled={submitting} onPress={onCancel} />
      </View>
    </View>
  );
}

const FORMALITY_LEVELS = Array.from({ length: FORMALITY_MAX - FORMALITY_MIN + 1 }, (_, i) => FORMALITY_MIN + i);

/** One choice from a fixed list, as chips. */
function Choices<T extends string | number>({
  label,
  hint,
  options,
  labels,
  describe,
  value,
  suggested,
  onChoose,
}: {
  label: string;
  hint?: string;
  options: readonly T[];
  labels: Record<T, string>;
  /** The screen-reader label for a chip, when its visible name needs context. */
  describe?: (name: string) => string;
  value: T | null;
  suggested: boolean;
  onChoose: (value: T) => void;
}) {
  return (
    <View style={styles.field}>
      <SectionLabel label={label} variant="label" suggested={suggested} />
      {hint && (
        <AppText variant="small" tone="muted">
          {hint}
        </AppText>
      )}
      <View style={styles.chips}>
        {options.map((option) => (
          <Chip
            key={option}
            label={labels[option]}
            accessibilityLabel={describe?.(labels[option])}
            selected={value === option}
            onPress={() => onChoose(option)}
          />
        ))}
      </View>
    </View>
  );
}

/** Marks a value filled in by a suggestion until the user changes it. */
function SuggestedTag() {
  return (
    <AppText variant="small" tone="accent">
      Suggested, check it
    </AppText>
  );
}

function SectionLabel({ label, variant, suggested }: { label: string; variant: 'kicker' | 'label'; suggested: boolean }) {
  return (
    <View style={styles.labelRow}>
      <AppText variant={variant}>{label}</AppText>
      {suggested && <SuggestedTag />}
    </View>
  );
}

function Field({
  label,
  hint,
  suggested = false,
  value,
  onChange,
  placeholder,
  max,
}: {
  label: string;
  hint?: string;
  suggested?: boolean;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  max: number;
}) {
  return (
    <View style={styles.field}>
      <SectionLabel label={label} variant="label" suggested={suggested} />
      {hint && (
        <AppText variant="small" tone="muted">
          {hint}
        </AppText>
      )}
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.inkMuted}
        maxLength={max}
        style={styles.input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.xl },
  section: { gap: space.md },
  photo: { width: '100%', aspectRatio: 3 / 4, borderRadius: radii.sm, backgroundColor: colors.sand },
  photoPlaceholder: {
    aspectRatio: 3 / 4,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.inkMuted,
    borderRadius: radii.sm,
    justifyContent: 'flex-end',
    padding: space.lg,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  notice: { gap: space.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  field: { gap: space.xs },
  labelRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: space.sm },
  input: {
    minHeight: minTouch,
    borderBottomWidth: 1,
    borderBottomColor: colors.ink,
    fontFamily: fonts.sans,
    fontSize: 17,
    color: colors.ink,
    paddingVertical: space.sm,
  },
  actions: { gap: space.sm },
});
