import { ExcalidrawElement } from "../../element/types";
import { AppState } from "../../types";
import {
  clearAppStateForLocalStorage,
  getDefaultAppState,
} from "../../appState";
import { clearElementsForLocalStorage } from "../../element";
import { STORAGE_KEYS } from "../app_constants";
import { loadLibraryItemsFromStorage } from "./libraryStorage";

export const saveUsernameToLocalStorage = (username: string) => {
  try {
    localStorage.setItem(
      STORAGE_KEYS.LOCAL_STORAGE_COLLAB,
      JSON.stringify({ username }),
    );
  } catch (error: any) {
    // Unable to access window.localStorage
    console.error(error);
  }
};

export const importUsernameFromLocalStorage = (): string | null => {
  try {
    const data = localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_COLLAB);
    if (data) {
      return JSON.parse(data).username;
    }
  } catch (error: any) {
    // Unable to access localStorage
    console.error(error);
  }

  return null;
};

export const importFromLocalStorage = () => {
  let savedElements = null;
  let savedState = null;

  const currentContainerName = getContainerNameFromStorage();

  try {
    // savedElements = localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS);
    savedElements = localStorage.getItem(currentContainerName);
    savedState = localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_APP_STATE);
  } catch (error: any) {
    // Unable to access localStorage
    console.error(error);
  }

  let elements: ExcalidrawElement[] = [];
  if (savedElements) {
    try {
      elements = clearElementsForLocalStorage(JSON.parse(savedElements));
    } catch (error: any) {
      console.error(error);
      // Do nothing because elements array is already empty
    }
  }

  let appState = null;
  if (savedState) {
    try {
      const persistedAppState = clearAppStateForLocalStorage(
        JSON.parse(savedState) as Partial<AppState>,
      );
      const elementIds = new Set(elements.map((element) => element.id));
      const groupIds = new Set(
        elements.flatMap((element) => element.groupIds || []),
      );
      const keepExistingIds = (ids: Record<string, boolean> = {}) =>
        Object.fromEntries(
          Object.entries(ids).filter(
            ([id, isSelected]) => isSelected && elementIds.has(id),
          ),
        );
      const selectedGroupIds = Object.fromEntries(
        Object.entries(persistedAppState.selectedGroupIds || {}).filter(
          ([id, isSelected]) => isSelected && groupIds.has(id),
        ),
      );
      appState = {
        ...getDefaultAppState(),
        ...persistedAppState,
        selectedElementIds: keepExistingIds(
          persistedAppState.selectedElementIds,
        ),
        previousSelectedElementIds: keepExistingIds(
          persistedAppState.previousSelectedElementIds,
        ),
        selectedGroupIds,
        editingGroupId:
          persistedAppState.editingGroupId &&
          groupIds.has(persistedAppState.editingGroupId)
            ? persistedAppState.editingGroupId
            : null,
        selectedLinearElement:
          persistedAppState.selectedLinearElement &&
          elementIds.has(persistedAppState.selectedLinearElement.elementId)
            ? persistedAppState.selectedLinearElement
            : null,
        ...(elements.length === 0 ? { openMenu: null } : {}),
      };
    } catch (error: any) {
      console.error(error);
      // Do nothing because appState is already null
    }
  }
  return { elements, appState };
};

export const getElementsStorageSize = () => {
  try {
    const currentContainerName = getContainerNameFromStorage();
    // const elements = localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS);
    const elements = localStorage.getItem(currentContainerName);
    const elementsSize = elements?.length || 0;
    return elementsSize;
  } catch (error: any) {
    console.error(error);
    return 0;
  }
};

export const getTotalStorageSize = () => {
  try {
    const appState = localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_APP_STATE);
    const collab = localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_COLLAB);
    const library = localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_LIBRARY);
    const librarySize = localStorage.getItem(
      STORAGE_KEYS.LOCAL_STORAGE_LIBRARY_SIZE,
    );

    const appStateSize = appState?.length || 0;
    const collabSize = collab?.length || 0;
    const savedLibrarySize = Number(librarySize) || library?.length || 0;

    return (
      appStateSize + collabSize + savedLibrarySize + getElementsStorageSize()
    );
  } catch (error: any) {
    console.error(error);
    return 0;
  }
};

export const getLibraryItemsFromStorage = loadLibraryItemsFromStorage;

export const setContainerIdToStorage = (id: string) => {
  if (id) {
    localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_CONTAINER_ID, id);
  }
};

export const setContainerNameToStorage = (name: string) => {
  if (name) {
    localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_CONTAINER_NAME, name);
  }
};

export const getContainerIdFromStorage = () => {
  return localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_CONTAINER_ID);
};

export const getContainerNameFromStorage = () => {
  return (
    localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_CONTAINER_NAME) ||
    STORAGE_KEYS.LOCAL_STORAGE_DEFAULT_CONTAINER_NAME
  );
};

export const getContainerListFromStorage = (): string[] => {
  try {
    return JSON.parse(
      localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_CONTAINER_LIST) ||
        `["${STORAGE_KEYS.LOCAL_STORAGE_DEFAULT_CONTAINER_NAME}"]`,
    );
  } catch (err) {
    console.error("localStorage getContainerList error", err);
    return [STORAGE_KEYS.LOCAL_STORAGE_DEFAULT_CONTAINER_NAME];
  }
};

export const setContainerListToStorage = (list: string[] = []) => {
  localStorage.setItem(
    STORAGE_KEYS.LOCAL_STORAGE_CONTAINER_LIST,
    JSON.stringify(list),
  );
};

export const getElementsFromStorage = (
  containerName?: string,
): ExcalidrawElement[] => {
  const currentContainerName = getContainerNameFromStorage();

  return JSON.parse(
    localStorage.getItem(containerName || currentContainerName) || "[]",
  );
};

export const setElementsToStorage = (elements: ExcalidrawElement[] = []) => {
  const currentContainerName = getContainerNameFromStorage();

  localStorage.setItem(currentContainerName, JSON.stringify(elements));
};

export const renameContainerNameToStorage = (
  oldName: string,
  newName: string,
) => {
  if (!(oldName && newName)) {
    console.warn(
      `Não é possível renomear: os nomes antigo (${oldName}) e novo (${newName}) precisam existir.`,
    );
  }

  const elements = getElementsFromStorage();

  setContainerNameToStorage(newName);

  setElementsToStorage(elements);

  localStorage.removeItem(oldName);

  const containerList = getContainerListFromStorage();

  const newContainerList = containerList.map((name: string) => {
    if (name === oldName) {
      return newName;
    }
    return name;
  });

  setContainerListToStorage(newContainerList);
};

export const removeContainerFromStorage = (containerName: string) => {
  localStorage.removeItem(containerName);

  const containerList = getContainerListFromStorage();

  const newContainerList = containerList.filter((name: string) => {
    return name !== containerName;
  });

  setContainerListToStorage(newContainerList);
};

export const getAllContainerListElementsFromStorage = () => {
  const containerList = getContainerListFromStorage();

  return containerList.reduce((prevElements, containerName) => {
    const _elements = getElementsFromStorage(containerName);

    return [...prevElements, ..._elements];
  }, [] as ExcalidrawElement[]);
};
