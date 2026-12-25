export default function textToSvgURL(text: string) {
  const blob = new Blob([text], {type: 'image/svg+xml;charset=utf-8'});

  // * because iOS Safari doesn't want to eat objectURL
  return new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(reader.result as string);
    };
    reader.readAsDataURL(blob);
  });
}
