import { API_BASE_URL } from "../config/api.js";

// Upload with the open preset (used until the server has the Cloudinary key)
const presetImageUpload = async (file) => {
  const cloudName = import.meta.env?.VITE_CLOUDINARY_CLOUD_NAME;
  const uploadPreset = import.meta.env?.VITE_CLOUDINARY_UPLOAD_PRESET;

  // Validate environment variables
  if (!cloudName) {
    throw new Error('Cloudinary cloud name is not configured. Please check your .env.local file.');
  }

  if (!uploadPreset) {
    throw new Error('Cloudinary upload preset is not configured. Please check your .env.local file.');
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', uploadPreset);
  formData.append('cloud_name', cloudName);

  try {
    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`,
      {
        method: 'POST',
        body: formData,
      }
    );

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error?.message || `Image upload failed: ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    
    if (!data.secure_url) {
      throw new Error('Upload successful but no image URL returned');
    }

    return data.secure_url;
  } catch (error) {
    console.error('Cloudinary upload error:', error);
    // Re-throw with a user-friendly message
    if (error.message) {
      throw error;
    }
    throw new Error('Failed to upload image. Please try again.');
  }
};

// Upload PDF/document with the open preset - raw/upload for documents
const presetDocumentUpload = async (file) => {
  const cloudName = import.meta.env?.VITE_CLOUDINARY_CLOUD_NAME;
  const uploadPreset = import.meta.env?.VITE_CLOUDINARY_UPLOAD_PRESET;

  if (!cloudName) {
    throw new Error('Cloudinary cloud name is not configured.');
  }

  if (!uploadPreset) {
    throw new Error('Cloudinary upload preset is not configured.');
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', uploadPreset);
  formData.append('cloud_name', cloudName);
  formData.append('resource_type', 'auto');

  try {
    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${cloudName}/raw/upload`,
      {
        method: 'POST',
        body: formData,
      }
    );

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error?.message || `Document upload failed: ${response.status}`);
    }

    const data = await response.json();
    
    if (!data.secure_url) {
      throw new Error('Upload successful but no document URL returned');
    }

    return data.secure_url;
  } catch (error) {
    console.error('Cloudinary document upload error:', error);
    if (error.message) {
      throw error;
    }
    throw new Error('Failed to upload document. Please try again.');
  }
};

// Ask Cloudinary for a resized copy in the browser's best format (webp/avif)
// instead of the full-size original. Non-Cloudinary URLs pass through untouched.
export const cldImg = (url, width) =>
  url?.startsWith("https://res.cloudinary.com/")
    ? url.replace("/image/upload/", `/image/upload/f_auto,q_auto,c_limit,w_${width}/`)
    : url;

// Upload signed by our server, which chooses the parameters (for a student
// document: its name, the student's folder and private delivery). null when
// the server has no Cloudinary key yet (503), or is an older one without the
// route (404, e.g. mid-deploy or after a rollback): the open preset is used.
export const signedUpload = async (file, resourceType, route) => {
  const res = await fetch(`${API_BASE_URL}${route}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${localStorage.getItem("token")}` },
  });
  if (res.status === 503 || res.status === 404) return null;
  const sig = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(sig.message || "Could not start the upload");

  const formData = new FormData();
  formData.append("file", file);
  formData.append("api_key", sig.apiKey);
  formData.append("signature", sig.signature);
  for (const [k, v] of Object.entries(sig.params)) formData.append(k, v);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloudName}/${resourceType}/upload`, {
    method: "POST",
    body: formData,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.secure_url) {
    throw new Error(data.error?.message || `Upload failed: ${response.status}`);
  }
  return data.secure_url;
};

// Admin uploads (blog, success stories): public files.
export const uploadImageToCloudinary = async (file) =>
  (await signedUpload(file, "image", "/admin/upload-signature")) ?? presetImageUpload(file);
export const uploadDocumentToCloudinary = async (file) =>
  (await signedUpload(file, "raw", "/admin/upload-signature")) ?? presetDocumentUpload(file);

// A student's document: private, opened only through our server.
export const uploadPrivateDocument = async (file) =>
  (await signedUpload(file, "raw", "/documents/upload-signature")) ?? presetDocumentUpload(file);
