async function connectGanCube(customMacAddressProvider, showAllDevices = false) {
    const selection = showAllDevices ? { acceptAllDevices: true } : {
        filters: [{ namePrefix: "GAN" }, { namePrefix: "MG" }, { namePrefix: "AiCube" }]
    };
    const device = await navigator.bluetooth.requestDevice({
        ...selection,
        optionalServices: [GAN_GEN2_SERVICE, GAN_GEN3_SERVICE, GAN_GEN4_SERVICE],
        optionalManufacturerData: GAN_CIC_LIST
    });

    try {
        // Advertisements can stop as soon as GATT connects. Look for the address first.
        const automaticMac = await customMacAddressProvider?.(device, false)
            || (typeof device.watchAdvertisements === "function" && await autoRetrieveMacAddress(device));
        async function getSalt() {
            const mac = automaticMac || await customMacAddressProvider?.(device, true);
            if (!mac) throw new Error("Unable to determine cube MAC address, connection is not possible!");
            device.mac = mac;
            return Uint8Array.from(mac.split(/[:-\s]+/).reverse(), (byte) => parseInt(byte, 16));
        }

        // In the unfiltered picker, verify the service and both characteristics before asking for a MAC.
        const salt = showAllDevices ? null : await getSalt();
        return await openGanCube(device, salt, getSalt);
    } catch (error) {
        if (device.gatt?.connected) device.gatt.disconnect();
        if (showAllDevices && error.name === "NotFoundError") {
            throw new Error("This device does not expose the Bluetooth services of a supported GAN cube.");
        }
        throw error;
    }
}
