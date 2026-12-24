import InputField from '@components/inputField';

/**
 * A core input field with a plain-text label. Not `InputFieldTsx`: it takes a
 * label from the language pack only, and empties a `labelText` one.
 */
export default function TextField(props: {
  label: string,
  FieldClass?: typeof InputField,
  onInput: (value: string) => void,
  onEnter?: () => void
}) {
  const field = new (props.FieldClass ?? InputField)({
    labelText: props.label,
    plainText: true,
    autocomplete: 'off',
    onRawInput: (value) => props.onInput(value)
  });
  field.input.addEventListener('keydown', (e) => {
    if(e.key === 'Enter') props.onEnter?.();
  });
  return field.container;
}
