import { notFound } from 'next/navigation';

// Toute adresse inconnue affiche la page « introuvable » traduite, pas celle de Next.js en anglais.
export default function UnknownPage() {
  notFound();
}
