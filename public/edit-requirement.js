// Requirement Editing Module
// Add this to your app.js or include as separate module

let editingRequirementId = null;

export async function openEditRequirementModal(requirementId, requirement) {
  editingRequirementId = requirementId;
  const form = document.querySelector("#edit-requirement-form");
  if (!form) {
    console.error("Edit form not found in DOM");
    return;
  }

  const message = document.querySelector("#edit-message");
  
  // Populate form with current values
  const fields = ["productName", "quantity", "unit", "description", "requiredBy"];
  for (const field of fields) {
    const input = form.querySelector(`[name="${field}"]`);
    if (input) input.value = requirement[field] || "";
  }

  // Handle multi-select fields
  const criteria = requirement.matchingCriteria || {};
  for (const [criteriaKey, criteriaValues] of Object.entries(criteria)) {
    const select = form.querySelector(`[name="${criteriaKey}"]`);
    if (select && Array.isArray(criteriaValues)) {
      Array.from(select.options).forEach(option => {
        option.selected = criteriaValues.includes(option.value);
      });
    }
  }

  // Handle checkbox
  const otcCheckbox = form.querySelector("[name='otcRequired']");
  if (otcCheckbox) {
    otcCheckbox.checked = criteria.otcRequired === true;
  }

  if (message) message.textContent = "";
  
  // Show modal
  const modal = document.querySelector("#edit-requirement-modal");
  if (modal) modal.showModal();
}

export function setupEditFormListener(apiFunction, selectedListFn, optionalNumberFn, notificationFn, loadMatchesFn) {
  const editForm = document.querySelector("#edit-requirement-form");
  if (!editForm) return;

  editForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    
    if (!editingRequirementId) {
      console.error("No requirement ID set for editing");
      return;
    }

    const form = event.currentTarget;
    const formData = new FormData(form);
    const message = document.querySelector("#edit-message");
    
    // Build matching criteria from form
    const matchingCriteria = {
      geography: selectedListFn(formData, "geography"),
      categories: selectedListFn(formData, "categories"),
      ...(form.elements.otcRequired?.checked ? { otcRequired: true } : {}),
      moqBands: selectedListFn(formData, "moqBands"),
      certifications: selectedListFn(formData, "certifications"),
      formats: selectedListFn(formData, "formats"),
      requiredAnnualCapacity: optionalNumberFn(formData.get("requiredAnnualCapacity")),
    };
    Object.keys(matchingCriteria).forEach(
      (key) => matchingCriteria[key] === undefined && delete matchingCriteria[key]
    );

    const payload = {
      productName: formData.get("productName"),
      quantity: Number(formData.get("quantity")),
      ...(formData.get("unit") ? { unit: formData.get("unit") } : {}),
      requiredBy: formData.get("requiredBy"),
      ...(formData.get("description") ? { description: formData.get("description") } : {}),
      ...(Object.keys(matchingCriteria).length ? { matchingCriteria } : {}),
    };

    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    button.textContent = "Saving…";
    if (message) message.textContent = "";

    try {
      const result = await apiFunction(`/requirements/${editingRequirementId}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });

      if (message) {
        message.textContent = result.matching?.status === "pending" 
          ? "Changes saved. Re-matching is running in the background."
          : "Changes saved.";
        message.classList.add("success");
      }

      setTimeout(() => {
        const modal = document.querySelector("#edit-requirement-modal");
        if (modal) modal.close();
        loadMatchesFn().catch((error) => console.warn("Unable to refresh matches", error));
        notificationFn("Requirement updated and re-matching started");
      }, 1000);
    } catch (error) {
      if (message) {
        message.textContent = error.message;
        message.classList.remove("success");
      }
    } finally {
      button.disabled = false;
      button.textContent = "Save changes";
    }
  });
}
