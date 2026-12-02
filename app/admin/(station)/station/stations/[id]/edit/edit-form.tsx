"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useRouter } from "next/navigation";
import { apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/components/ui/command";
import { ArrowLeft, Save, Users, ChevronsUpDown, UploadCloud, Trash2 } from "lucide-react";
import { uploadClientFile } from "@/lib/client-upload";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import nigerianLocations from "@/constant/nigerian-locations.json";
import { StationManagersSelector } from "@/components/station-managers-selector";

const Schema = z.object({
  name: z.string().min(2).max(100),
  state: z.string().min(2, "Please select a state"),
  lga: z.string().min(2, "Please select an LGA"),
  ward: z.string().min(2, "Please select a ward"),
  location: z.string().max(255).optional().or(z.literal("")),
  latitude: z.number().optional().nullable(),
  longitude: z.number().optional().nullable(),
  altitude: z.number().optional().nullable(),
  imageUrl: z.string().optional().nullable(),
  staffUserIds: z.array(z.string()).default([]),
});

type StationUser = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  phone?: string | null;
};

type StationEdit = {
  id: string;
  code: string;
  name: string;
  state: string | null;
  lga: string | null;
  ward: string | null;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  altitude: number | null;
  imageUrl: string | null;
  staffIds: string[];
};

export function EditStationForm({
  station,
  users,
}: {
  station: StationEdit;
  users: StationUser[];
}) {
  const router = useRouter();
  const backHref = `/admin/station/stations/${station.id}`;
  const [error, setError] = useState<string | null>(null);
  const [openStateSelect, setOpenStateSelect] = useState(false);
  const [openLgaSelect, setOpenLgaSelect] = useState(false);
  const [openWardSelect, setOpenWardSelect] = useState(false);
  const [imagePreview, setImagePreview] = useState<string | null>(station.imageUrl);
  const [uploadingImage, setUploadingImage] = useState(false);

  const { register, handleSubmit, formState, setValue, watch } = useForm({
    resolver: zodResolver(Schema),
    defaultValues: {
      name: station.name || "",
      state: station.state || "",
      lga: station.lga || "",
      ward: station.ward || "",
      location: station.location || "",
      latitude: station.latitude,
      longitude: station.longitude,
      altitude: station.altitude,
      imageUrl: station.imageUrl,
      staffUserIds: station.staffIds,
    },
  });

  const selectedStaffUserIds = watch("staffUserIds") || [];
  const selectedState = watch("state");
  const selectedLga = watch("lga");
  const selectedWard = watch("ward");

  const availableLgas = selectedState
    ? nigerianLocations.find((loc) => loc.state === selectedState)?.lgas || []
    : [];

  const availableWards = selectedLga
    ? availableLgas.find((lga) => lga.name === selectedLga)?.wards || []
    : [];

  const handleWardSelect = (wardName: string) => {
    setValue("ward", wardName, { shouldValidate: true });
    const wardObj = availableWards.find((ward) => ward.name === wardName);
    if (wardObj) {
      setValue("latitude", wardObj.latitude);
      setValue("longitude", wardObj.longitude);
    } else {
      setValue("latitude", null);
      setValue("longitude", null);
    }
  };

  const onSubmit = handleSubmit(async (values) => {
    setError(null);
    const res = await apiPatch<{ station: { id: string } }>(`/api/tenant/stations/${station.id}`, {
      ...values,
      staffUserIds: values.staffUserIds || [],
    });
    if (res.error) {
      setError(res.error.message);
      return;
    }
    router.push(backHref);
    router.refresh();
  });

  return (
    <form onSubmit={onSubmit} className="space-y-6 animate-in fade-in duration-500">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9 rounded-full"
            onClick={() => router.push(backHref)}
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h2 className="text-xl font-bold tracking-tight text-foreground uppercase tracking-widest">
              Edit Station
            </h2>
            <p className="text-xs text-muted-foreground">
              Update this station. Code <span className="font-mono">{station.code}</span> stays the same when the name changes.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="lg:col-span-1 border-stone-200 dark:border-stone-800 bg-white/60 dark:bg-stone-950/60 backdrop-blur-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold uppercase tracking-widest text-muted-foreground">
              Station Details
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <Label>Station Photo</Label>
              {imagePreview ? (
                <div className="relative rounded-lg border border-border overflow-hidden bg-muted">
                  <img src={imagePreview} alt="Station preview" className="h-36 w-full object-cover" />
                  <div className="absolute top-2 right-2">
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      className="h-7 text-xs px-2 shadow"
                      onClick={() => {
                        setImagePreview(null);
                        setValue("imageUrl", null);
                      }}
                    >
                      <Trash2 className="size-3.5 mr-1" /> Remove
                    </Button>
                  </div>
                </div>
              ) : (
                <label className="flex flex-col items-center justify-center h-32 border-2 border-dashed border-stone-300 dark:border-stone-700 rounded-lg cursor-pointer hover:bg-stone-50 dark:hover:bg-stone-900/50 transition-colors p-4">
                  {uploadingImage ? (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <SpinnerEllipsis />
                      <span>Uploading photo...</span>
                    </div>
                  ) : (
                    <>
                      <UploadCloud className="size-6 text-muted-foreground mb-1" />
                      <span className="text-xs font-medium text-foreground">Upload station photo</span>
                      <span className="text-[10px] text-muted-foreground mt-0.5">PNG, JPG, WebP up to 10MB</span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    disabled={uploadingImage}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      try {
                        setUploadingImage(true);
                        const url = await uploadClientFile(file);
                        setImagePreview(url);
                        setValue("imageUrl", url, { shouldValidate: true });
                      } catch (err: any) {
                        setError(err.message || "Failed to upload image.");
                      } finally {
                        setUploadingImage(false);
                      }
                    }}
                  />
                </label>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="name" className={formState.errors.name ? "text-destructive" : ""}>Station Name*</Label>
              <Input
                id="name"
                placeholder="e.g. Lagos Mainland Station"
                {...register("name")}
                className={formState.errors.name ? "border-destructive" : ""}
              />
              {formState.errors.name && <p className="text-xs text-destructive">{formState.errors.name.message as string}</p>}
            </div>

            <div className="space-y-2">
              <Label htmlFor="state" className={formState.errors.state ? "text-destructive" : ""}>State*</Label>
              <Popover open={openStateSelect} onOpenChange={setOpenStateSelect}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    id="state"
                    className={`w-full justify-between font-normal bg-background ${formState.errors.state ? "border-destructive" : ""}`}
                  >
                    <span className="truncate">{selectedState || "Select state..."}</span>
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                  <Command>
                    <CommandInput placeholder="Search state..." />
                    <CommandList className="max-h-[200px] overflow-y-auto">
                      <CommandEmpty>No state found.</CommandEmpty>
                      <CommandGroup>
                        {nigerianLocations.map((loc) => (
                          <CommandItem
                            key={loc.state}
                            value={loc.state.toLowerCase()}
                            onSelect={() => {
                              setValue("state", loc.state, { shouldValidate: true });
                              setValue("lga", "");
                              setValue("ward", "");
                              setValue("latitude", null);
                              setValue("longitude", null);
                              setOpenStateSelect(false);
                            }}
                            data-checked={selectedState === loc.state}
                          >
                            {loc.state}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
              <input type="hidden" {...register("state")} />
              {formState.errors.state && <p className="text-xs text-destructive">{formState.errors.state.message}</p>}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="lga" className={formState.errors.lga ? "text-destructive" : ""}>LGA*</Label>
                <Popover open={openLgaSelect} onOpenChange={setOpenLgaSelect}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      id="lga"
                      disabled={!selectedState}
                      className={`w-full justify-between font-normal bg-background ${formState.errors.lga ? "border-destructive" : ""}`}
                    >
                      <span className="truncate">{selectedLga || "Select LGA..."}</span>
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Search LGA..." />
                      <CommandList className="max-h-[200px] overflow-y-auto">
                        <CommandEmpty>No LGA found.</CommandEmpty>
                        <CommandGroup>
                          {availableLgas.map((lga) => (
                            <CommandItem
                              key={lga.name}
                              value={lga.name.toLowerCase()}
                              onSelect={() => {
                                setValue("lga", lga.name, { shouldValidate: true });
                                setValue("ward", "");
                                setValue("latitude", null);
                                setValue("longitude", null);
                                setOpenLgaSelect(false);
                              }}
                              data-checked={selectedLga === lga.name}
                            >
                              {lga.name}
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                <input type="hidden" {...register("lga")} />
                {formState.errors.lga && <p className="text-xs text-destructive">{formState.errors.lga.message}</p>}
              </div>

              <div className="space-y-2">
                <Label htmlFor="ward" className={formState.errors.ward ? "text-destructive" : ""}>Ward*</Label>
                <Popover open={openWardSelect} onOpenChange={setOpenWardSelect}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      id="ward"
                      disabled={!selectedLga}
                      className={`w-full justify-between font-normal bg-background ${formState.errors.ward ? "border-destructive" : ""}`}
                    >
                      <span className="truncate">{selectedWard || "Select ward..."}</span>
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Search ward..." />
                      <CommandList className="max-h-[200px] overflow-y-auto">
                        <CommandEmpty>No ward found.</CommandEmpty>
                        <CommandGroup>
                          {availableWards.map((ward) => (
                            <CommandItem
                              key={ward.name}
                              value={ward.name.toLowerCase()}
                              onSelect={() => {
                                handleWardSelect(ward.name);
                                setOpenWardSelect(false);
                              }}
                              data-checked={selectedWard === ward.name}
                            >
                              {ward.name}
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                <input type="hidden" {...register("ward")} />
                {formState.errors.ward && <p className="text-xs text-destructive">{formState.errors.ward.message}</p>}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="location" className={formState.errors.location ? "text-destructive" : ""}>Location / Address</Label>
              <Textarea
                id="location"
                placeholder="e.g. 10 Marina Street"
                {...register("location")}
                className={formState.errors.location ? "border-destructive" : ""}
                rows={3}
              />
              {formState.errors.location && <p className="text-xs text-destructive">{formState.errors.location.message}</p>}
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-1 border-stone-200 dark:border-stone-800 bg-white/60 dark:bg-stone-950/60 backdrop-blur-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold uppercase tracking-widest text-muted-foreground flex items-center gap-2">
              <Users size={16} className="text-primary" />
              Assign Station Managers
            </CardTitle>
          </CardHeader>
          <CardContent>
            <StationManagersSelector
              users={users}
              value={selectedStaffUserIds}
              onChange={(ids) => setValue("staffUserIds", ids, { shouldValidate: true })}
              error={formState.errors.staffUserIds?.message as string | undefined}
            />
          </CardContent>
        </Card>
      </div>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      <div className="flex items-center justify-end gap-3 pt-2">
        <Button
          type="button"
          variant="outline"
          onClick={() => router.push(backHref)}
          className="h-10 rounded-full px-5"
        >
          Cancel
        </Button>
        <Button
          type="submit"
          disabled={formState.isSubmitting}
          className="h-10 rounded-full px-5 gap-2"
        >
          {formState.isSubmitting ? (
            <>
              <SpinnerEllipsis />
              <span>Saving...</span>
            </>
          ) : (
            <>
              <Save className="h-4 w-4" />
              <span>Save Changes</span>
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
