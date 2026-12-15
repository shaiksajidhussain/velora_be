/** Central, product-owned provider policy. Users never need keys or provider switches. */
export const providerPolicy = {
  audiomack: false, // Implementation retained; disabled until VELORA chooses to obtain API access.
  jiosaavn: true,
  ytmusic: true,
} as const

