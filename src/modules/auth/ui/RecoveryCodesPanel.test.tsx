import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import i18n from "@shared/i18n";
import { RecoveryCodesPanel } from "./RecoveryCodesPanel";
import { saveFile } from "@shared/export/saveFile";
import { notify } from "@shared/ui/notify";

vi.mock("@shared/export/saveFile", () => ({ saveFile: vi.fn() }));
vi.mock("@shared/ui/notify", () => ({ notify: vi.fn() }));

function renderPanel() {
  render(
    <RecoveryCodesPanel
      codes={["AAAA-1111", "BBBB-2222"]}
      email="liomar.qa@pharos.test"
      doneLabel="Continuar"
      onDone={() => {}}
    />,
  );
}

describe("RecoveryCodesPanel · Descargar .txt (NC-191)", () => {
  beforeEach(async () => {
    await i18n.changeLanguage("es");
    vi.mocked(saveFile).mockReset();
    vi.mocked(notify).mockReset();
  });

  it("says where the file was saved", async () => {
    vi.mocked(saveFile).mockResolvedValue(
      "D:/Descargas/pharos-recovery-codes.txt",
    );
    renderPanel();
    await userEvent.click(
      screen.getByRole("button", { name: /Descargar \.txt/ }),
    );
    expect(saveFile).toHaveBeenCalledWith(
      "pharos-recovery-codes.txt",
      expect.stringContaining("AAAA-1111"),
      "text/plain",
    );
    expect(notify).toHaveBeenCalledWith(
      "Guardado en D:/Descargas/pharos-recovery-codes.txt",
      "success",
    );
  });

  it("shows no success message when the save fails", async () => {
    vi.mocked(saveFile).mockRejectedValue(new Error("disk full"));
    renderPanel();
    await userEvent.click(
      screen.getByRole("button", { name: /Descargar \.txt/ }),
    );
    expect(notify).not.toHaveBeenCalled();
  });
});
