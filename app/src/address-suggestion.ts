type AddressParts = {
  city?: string | null;
  street?: string | null;
  streetNumber?: string | null;
};

export function formatAddressSuggestion(address: AddressParts | undefined): string | undefined {
  const street = address?.street?.trim();
  if (!street) return undefined;
  const streetLine = [street, address?.streetNumber?.trim()].filter(Boolean).join(', ');
  const result = [address?.city?.trim(), streetLine].filter(Boolean).join(', ');
  return result.length >= 3 && result.length <= 250 ? result : undefined;
}
